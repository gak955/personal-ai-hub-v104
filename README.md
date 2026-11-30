# AI API Hub v1.0.4 — Android APK Project

پروژه کامل سورس اندروید برای برنامه Personal AI Hub PWA (نسخه وب 0.10.21، نسخه اندروید 1.0.4، `versionCode` 5) همراه با ساخت خودکار APK از طریق GitHub Actions.

نسخه 1.0.4 ادامه واقعی نسخه 1.0.3 است: همه قابلیت‌های قبلی حفظ شده و دو مورد معوقه 1.0.3 تکمیل شده‌اند — استخراج محتوای PDF/DOCX/XLSX/PPTX/ZIP با کتابخانه‌های کامل داخلی و ذخیره امن کلیدها با Android Keystore. فهرست دقیق تغییرات در `CHANGELOG.md` و وضعیت هر بند در `CHANGELOG_FA.md` (در پوشه تحویل، کنار همین ZIP) آمده است. خلاصه مهم‌ترین‌ها:

- **مدیریت فایل‌ها (File Manager):** نمای جدید «فایل‌ها» در منو؛ فایل‌ها در IndexedDB نسخه ۲ با شناسه یکتا، هش SHA-256، وضعیت سلامت و ارجاع‌های مستقل ذخیره می‌شوند. فایل‌های پروژه حالا محتوای واقعی دارند (قبلاً فقط نام و مشخصات بود).
- **حذف سه‌گانه مستقل:** حذف پیوست (فقط ارجاع)، حذف فایل از پروژه (فقط ارجاع)، حذف فایل اصلی (با فهرست ارجاع‌ها و تأیید صریح). نسخه‌ای که قبلاً به حافظه عمومی گوشی صادر شده دست نمی‌خورد.
- **بکاپ نسخه ۳:** شامل Providerها، گفتگوها، پروژه‌ها، تنظیمات و محتوای واقعی فایل‌ها (تا ۱۰ مگابایت برای هر فایل) با رمزگذاری AES-GCM و PBKDF2، بررسی هش، خلاصه پیش از بازیابی و بازگشت (rollback) در صورت خطا.
- **مهاجرت از 1.0.2:** پیش از مهاجرت، پشتیبان داخلی گرفته می‌شود؛ فایل‌های پروژه قدیمی که فقط مشخصات داشتند، بدون ساختن محتوای جعلی، «نیازمند انتخاب مجدد» علامت‌گذاری می‌شوند.
- **استخراج فایل با کتابخانه‌های کامل داخلی (جدید در 1.0.4):** محتوای PDF (pdf.js)، DOCX (mammoth)، XLSX (SheetJS full) و ZIP (JSZip) با کتابخانه‌های کاملِ داخلی استخراج می‌شود؛ PPTX با JSZip + XML. کتابخانه‌ها فقط هنگام انتخاب فایلِ همان قالب بارگذاری می‌شوند، آفلاین‌اند و هیچ CDNای در کار نیست. صوت، ویدئو و بسته‌های اندرویدی همچنان فقط شناسایی می‌شوند.
- **افزونه‌ها در این نسخه فعال نیستند.** زیرساخت افزونه‌ها فقط به‌صورت نمونه اولیه جداگانه (خارج از سورس برنامه) بررسی شده و اجرای افزونه در برنامه به‌صورت پیش‌فرض غیرفعال است. جزئیات در `CHANGELOG_FA.md` بند ۱۸ و ۱۹.
- **پشتیبان‌گیری خودکار اندروید خاموش است** (`allowBackup=false`) تا داده‌های حساس در بکاپ ابری دستگاه کپی نشوند.
- **ذخیره امن Android Keystore (جدید در 1.0.4):** کلیدهای API با EncryptedSharedPreferences و کلید Android Keystore ذخیره می‌شوند؛ مهاجرت از IndexedDB قدیمی به‌صورت خودکار و با تأیید انجام می‌شود. محدودیت صادقانه: Keystore کلید را در حالت سکون محافظت می‌کند، اما در برابر اسکریپت مخرب هم‌مبدأ در حال اجرا محافظت کامل نمی‌دهد.

---

## 🇮🇷 راهنمای گام‌به‌گام ساخت APK با گوشی اندروید (بدون نیاز به کامپیوتر یا Android Studio)

### مرحله ۱: ایجاد یک مخزن رایگان در گیت‌هاب (GitHub)
1. در مرورگر گوشی خود وارد سایت [github.com](https://github.com) شوید.
2. از منوی مرورگر (سه نقطه بالای کروم)، گزینه **Desktop site (سایت مخصوص رایانه)** را تیک بزنید تا دکمه‌های بارگذاری به راحتی دیده شوند.
3. روی علامت **+** در بالای صفحه کلیک کنید و گزینه **New repository** را انتخاب کنید.
4. در بخش **Repository name** نامی مثل `personal-ai-hub` بنویسید.
5. نوع مخزن را روی **Public** (عمومی) قرار دهید (برای دریافت بی‌نهایت دقیقه ساخت رایگان) یا **Private** (شخصی).
6. روی دکمه سبز رنگ **Create repository** کلیک کنید.

### مرحله ۲: آپلود فایل‌های پروژه
1. در صفحه مخزن جدید، روی پیوند **uploading an existing file** کلیک کنید.
2. محتویات این پوشه را انتخاب و آپلود کنید (یا در صورت استخراج ZIP در گوشی، پوشه‌ها و فایل‌ها را اضافه کنید). مطمئن شوید فایل `gradlew` و پوشه‌های `app/` و `.github/` هم آپلود شده‌اند.
3. در پایین صفحه، روی دکمه سبز رنگ **Commit changes** کلیک کنید.

### مرحله ۳: ساخت خودکار APK و دانلود
1. در بالای مخزن خود روی برگه **Actions** کلیک کنید.
2. گردش کار **Build Android APK** به صورت خودکار شروع به ساخت می‌کند (اول تست‌های JavaScript اجرا می‌شوند، بعد ساخت APK).
3. چند دقیقه صبر کنید تا تیک سبز رنگ ظاهر شود.
4. روی عنوان اجرای تمام شده کلیک کنید.
5. به پایین صفحه (بخش **Artifacts**) بروید و این دو فایل را دانلود کنید:
   - **`AI_API_Hub_v1.0.4_Debug`** — نسخه دیباگ (`com.personalai.hub.debug`)، برای نصب و آزمایش روی گوشی.
   - **`AI_API_Hub_v1.0.4_Release_Unsigned`** — نسخه release **بدون امضا**؛ برای انتشار رسمی کافی نیست (بخش امضا در پایین را ببینید).
6. فایل دانلودی را در گوشی استخراج کرده، روی فایل با پسوند `.apk` ضربه بزنید و گزینه **Install** را انتخاب نمایید.

### امضای نسخه Release (فقط برای انتشار رسمی)
APK بدون امضای اختصاصی برای انتشار در Play Store کافی نیست. برای امضای نسخه release:

1. یک keystore اختصاصی بسازید و آن را **هرگز** در مخزن عمومی قرار ندهید.
2. در مخزن GitHub، در بخش Settings → Secrets and variables → Actions، این Secretها را بسازید: `ANDROID_KEYSTORE_BASE64` (محتوای keystore به‌صورت base64)، `ANDROID_KEYSTORE_PASSWORD`، `ANDROID_KEY_ALIAS` و `ANDROID_KEY_PASSWORD`.
3. پس از آن، بخش امضا را مطابق راهنمای رسمی Android/Gradle به `app/build.gradle.kts` اضافه کنید و workflow را طوری تغییر دهید که پیش از `assembleRelease`، keystore را از Secretها بازیابی کند. در این سورس، هیچ keystore و هیچ رمزی قرار داده نشده است.

### اجرای تست‌ها (روی کامپیوتر، بدون نیاز به Android Studio)
تست‌های JavaScript بدون هیچ وابستگی خارجی و با `node:test` اجرا می‌شوند:

```sh
npm test
```

تست‌ها منطق هسته (`app/src/main/assets/www/pah103.js`)، استخراج با کتابخانه‌های داخلی (`extract104.js`) و قرارداد پل ذخیره امن را پوشش می‌دهند: هش SHA-256، طبقه‌بندی فایل، حذف ارجاع در برابر حذف فایل اصلی، رمزگذاری/رمزگشایی بکاپ، بکاپ نسخه ۳ و بازیابی، مهاجرت از نسخه ۱، سطوح پردازش فایل، حالت‌های مرزی SSE، قطع درخواست هنگام تغییر Provider، رد دسترسی‌های افزونه، استخراج واقعی PDF/DOCX/XLSX/PPTX/ZIP با فیکسچرهای ساخته‌شده با همان کتابخانه‌ها، و قرارداد مهاجرت به Keystore.

---

## 🔒 معماری امنیتی ارتباط جاوااسکریپت و اندروید
- این نسخه از استاندارد پیشرفته `WebViewCompat.addWebMessageListener` با محدودسازی منحصربه‌فرد به مبدأ `https://appassets.androidplatform.net` استفاده می‌کند.
- موتور WebKit هویت و فریم فرستنده را به صورت سیستمی اعتبارسنجی می‌کند؛ بنابراین فریم‌های ایزوله کاربری (مانند runner-frame) یا کدهای ناشناس هرگز اجازه فراخوانی توابع ذخیره‌سازی بومی را ندارند.
- پیوندهای خارجی هرگز درون WebView اصلی برنامه باز نخواهند شد.
- انتخاب فایل با Storage Access Framework انجام می‌شود و در صورت پشتیبانی ارائه‌دهنده، مجوز خواندن ماندگار (persistable) گرفته می‌شود تا فایل پس از ری‌استارت هم قابل خواندن بماند.

---

## 🇬🇧 English Quick Start

### Build with GitHub Actions
1. Push this directory to your GitHub repository.
2. GitHub Actions will automatically trigger `.github/workflows/build-apk.yml` (tests run first, then the build).
3. Once completed, download the compiled APKs from the **Artifacts** section of the run: `AI_API_Hub_v1.0.4_Debug` and `AI_API_Hub_v1.0.4_Release_Unsigned` (unsigned — see the signing section above before any official release).

### Build with Android Studio (Local PC)
1. Open this directory in Android Studio.
2. Let Gradle sync.
3. Select **Build > Build Bundle(s) / APK(s) > Build APK(s)**.
4. Output APK location: `app/build/outputs/apk/debug/app-debug.apk`.

### Run the tests
```sh
npm test
```

## Security policy (unchanged from v0.10.22, plus v1.0.4 notes)

- Runner Secure mode blocks remote images as well as external scripts and fonts. Inline HTML/CSS/JavaScript and `data:` / `blob:` images remain allowed.
- More Compatibility and Open Access CSP policies are unchanged.
- Android Network Security Config trusts system CA certificates only by default. User-installed/custom CA certificates are not trusted by this app configuration. HTTPS certificate and hostname validation remain enabled; no permissive SSL error handler or custom trust-all manager is used.
- The app's own provider/API requests run in the trusted main app context and are separate from the sandboxed Runner iframe policy.
- Android auto-backup is disabled (`allowBackup=false`) and backup rules exclude app data, databases and shared preferences as defence-in-depth.
- Android Keystore secure storage IS implemented in v1.0.4 (EncryptedSharedPreferences + MasterKey AES256_GCM, dependency `androidx.security:security-crypto:1.1.0-alpha06`); API keys migrate from IndexedDB with verification, and the legacy box is deleted only after verification. The IndexedDB AES-GCM path remains only as a visible fallback when the Keystore bridge is unavailable. Keystore protects keys at rest; it does not fully protect against a same-origin malicious script at runtime, because JavaScript needs the plaintext key to call providers directly.
