package com.personalai.hub

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.util.Log
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import java.security.KeyStore

/**
 * Secure credential storage for AI API Hub v1.0.4.
 *
 * Design: EncryptedSharedPreferences backed by a MasterKey that lives
 * in the Android Keystore (AES256_GCM). The key material is generated
 * inside the Keystore and never leaves it; EncryptedSharedPreferences
 * only ever handles ciphertext on disk (keys encrypted with
 * AES256_SIV, values with AES256_GCM).
 *
 * Why EncryptedSharedPreferences instead of raw Keystore + manual
 * encryption: the values here are small per-provider API keys, the
 * Jetpack wrapper is the documented pattern for exactly this shape
 * of data, and it avoids hand-rolled key/IV/ciphertext plumbing in
 * this codebase. The encrypted backup export (PBKDF2/AES-GCM, v3)
 * stays independent of the Keystore so cross-device restore still
 * works; it is driven from the in-memory credential session in JS.
 *
 * Honest limit: this protects keys AT REST on the device. It does
 * not fully protect against a same-origin malicious script at
 * runtime, because the WebView JavaScript still needs the plaintext
 * key to call providers directly. The bridge never bulk-exports
 * keys and never logs values.
 *
 * No value is ever written to a log. Provider ids are validated
 * against the same pattern the JS bridge contract enforces.
 */
class SecureCredentialStore(context: Context) {

    private val appContext: Context = context.applicationContext

    @Volatile
    private var cachedPrefs: SharedPreferences? = null
    private val prefsLock = Any()

    companion object {
        private const val TAG = "SecureCredentialStore"
        const val PREFS_NAME = "pah_secure_credentials"
        const val MAX_VALUE_LENGTH = 4096
        private val PROVIDER_ID_PATTERN = Regex("^[A-Za-z0-9_-]{1,64}$")
    }

    private fun createPrefs(): SharedPreferences {
        val masterKey = MasterKey.Builder(appContext)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        return EncryptedSharedPreferences.create(
            appContext,
            PREFS_NAME,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }

    private fun prefs(): SharedPreferences {
        cachedPrefs?.let { return it }
        synchronized(prefsLock) {
            cachedPrefs?.let { return it }
            val created = createPrefs()
            cachedPrefs = created
            return created
        }
    }

    /**
     * Regenerates the Keystore master key after permanent invalidation
     * (for example a lock-screen change). The old encrypted values
     * cannot be recovered with the new key; the caller must re-store
     * credentials from the in-memory session. Returns true when a
     * fresh store is ready, false otherwise. Never falls back to
     * plaintext storage.
     */
    private fun regenerateAfterInvalidation(): Boolean {
        synchronized(prefsLock) {
            cachedPrefs = null
            try {
                val keyStore = KeyStore.getInstance("AndroidKeyStore")
                keyStore.load(null)
                keyStore.deleteEntry(MasterKey.DEFAULT_MASTER_KEY_ALIAS)
            } catch (e: Exception) {
                Log.w(TAG, "Could not delete invalidated master key entry")
            }
            try {
                appContext.deleteSharedPreferences(PREFS_NAME)
            } catch (e: Exception) {
                Log.w(TAG, "Could not delete invalidated secure preferences")
            }
            return try {
                cachedPrefs = createPrefs()
                true
            } catch (e: Exception) {
                Log.w(TAG, "Could not recreate secure preferences after invalidation")
                false
            }
        }
    }

    /** "available" | "invalidated" | "unavailable". "invalidated" means the key was regenerated and the caller should re-store credentials. */
    fun status(): String {
        return try {
            prefs()
            "available"
        } catch (e: KeyPermanentlyInvalidatedException) {
            if (regenerateAfterInvalidation()) "invalidated" else "unavailable"
        } catch (e: Exception) {
            Log.w(TAG, "Secure storage status check failed")
            "unavailable"
        }
    }

    fun isValidProviderId(providerId: String?): Boolean {
        return providerId != null && PROVIDER_ID_PATTERN.matches(providerId)
    }

    private fun isValidValue(value: String?): Boolean {
        return value != null && value.isNotEmpty() && value.length <= MAX_VALUE_LENGTH
    }

    fun putCredential(providerId: String, value: String): Boolean {
        if (!isValidProviderId(providerId) || !isValidValue(value)) return false
        return try {
            prefs().edit().putString(providerId, value).commit()
        } catch (e: KeyPermanentlyInvalidatedException) {
            if (!regenerateAfterInvalidation()) return false
            try {
                prefs().edit().putString(providerId, value).commit()
            } catch (retry: Exception) {
                Log.w(TAG, "Secure storage put failed after key regeneration")
                false
            }
        } catch (e: Exception) {
            Log.w(TAG, "Secure storage put failed")
            false
        }
    }

    fun getCredential(providerId: String): String? {
        if (!isValidProviderId(providerId)) return null
        return try {
            prefs().getString(providerId, null)
        } catch (e: KeyPermanentlyInvalidatedException) {
            // Values encrypted under the invalidated key are unrecoverable.
            regenerateAfterInvalidation()
            null
        } catch (e: Exception) {
            Log.w(TAG, "Secure storage get failed")
            null
        }
    }

    fun deleteCredential(providerId: String): Boolean {
        if (!isValidProviderId(providerId)) return false
        return try {
            prefs().edit().remove(providerId).commit()
        } catch (e: KeyPermanentlyInvalidatedException) {
            if (!regenerateAfterInvalidation()) return false
            // After regeneration the store is empty, so the entry is gone.
            true
        } catch (e: Exception) {
            Log.w(TAG, "Secure storage delete failed")
            false
        }
    }

    fun listProviderIds(): Set<String> {
        return try {
            prefs().all.keys.filter { isValidProviderId(it) }.toSet()
        } catch (e: KeyPermanentlyInvalidatedException) {
            regenerateAfterInvalidation()
            emptySet()
        } catch (e: Exception) {
            Log.w(TAG, "Secure storage list failed")
            emptySet()
        }
    }

    fun clearAll(): Boolean {
        return try {
            prefs().edit().clear().commit()
        } catch (e: KeyPermanentlyInvalidatedException) {
            regenerateAfterInvalidation()
        } catch (e: Exception) {
            Log.w(TAG, "Secure storage clear failed")
            false
        }
    }
}
