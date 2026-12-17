# rtler — راست‌چین کردن متن فارسی Claude و ترمینال (RTL)

ابزار رایگان و متن‌باز برای **راست‌چین کردن متن فارسی** و نمایش درست متن‌های ترکیبی فارسی/انگلیسی (RTL/LTR) و Markdown — برای وقتی که ترمینال، جواب Claude Code یا ChatGPT یا هر ابزار دیگه‌ای رو به هم می‌ریزه.

**A viewer for mixed RTL/LTR text (Persian, Arabic, Hebrew + English) and Markdown** — for when your terminal mangles bidirectional output from Claude Code and other AI tools.

**[راست‌چین کردن آنلاین متن، بدون نصب](https://amirh3347.github.io/rtler/app/)** · [وب‌سایت](https://amirh3347.github.io/rtler/) · [English site](https://amirh3347.github.io/rtler/en/)

![راست‌چین کردن متن فارسی و انگلیسی و Markdown در rtler](docs/screenshot-dark.png)

## English

Terminals render Persian/Arabic mixed with English poorly. rtler gives every paragraph, heading, list item, table cell and line its own direction (based on the share of RTL vs LTR words, not just the first letter), keeps code and math LTR, and renders Markdown properly.

```bash
git clone https://github.com/amirh3347/rtler.git && cd rtler
./rtler.py           # starts a local server on 127.0.0.1:8765 and opens your browser
./rtler.py --app     # opens as a standalone Chrome/Chromium window
./install.sh         # optional: `rtler` command + app-menu entry
```

Requirements: Python 3.8+ only (standard library). All front-end libraries are vendored in `static/vendor`, so it works offline.

- Tabs (rename, reorder, pin, undo delete), Markdown / plain-text per tab, edit / split / preview with **scroll sync**
- Math (KaTeX), Mermaid diagrams, syntax highlighting, dark/light theme
- Paste anywhere, drag & drop files, **auto-capture clipboard** when the window regains focus
- Terminal-artifact cleanup (ANSI codes, box borders, `⏺` markers) and **re-joining hard-wrapped lines**
- Search across tabs (Ctrl+K), per-tab version history, export, copy as HTML, print / PDF
- `rtler push` from the shell, and a **Claude Code `Stop` hook** (`./rtler.py claude-hook install`) that shows replies in rtler
- Data is stored in `data/state.json`; the server only listens on localhost and rejects foreign hosts/origins

---

## فارسی

### اجرا

```bash
git clone https://github.com/amirh3347/rtler.git && cd rtler
./rtler.py            # سرور رو بالا میاره و مرورگر رو باز می‌کنه
./rtler.py --app      # توی یه پنجره مستقل (Chrome) باز میشه، مثل یه اپ جدا
./install.sh          # اختیاری: دستور `rtler` و آیکون توی منوی برنامه‌ها
```

فقط Python 3 لازمه (بدون هیچ وابستگی). همه کتابخونه‌ها (marked، KaTeX، Mermaid، highlight.js) توی `static/vendor` هستن و آفلاین کار می‌کنه. آدرس: `http://127.0.0.1:8765`.

### امکانات

**نمایش**
- **جهت هوشمند**: هر پاراگراف، تیتر، آیتم لیست، سلول جدول و خط جداگانه جهت‌دهی میشه — بر اساس نسبت کلمات فارسی به انگلیسی، نه فقط اولین حرف. جهت رو میشه دستی هم راست‌چین/چپ‌چین کرد.
- **Markdown یا متن ساده**، برای هر تب جداگانه. کد با رنگ‌بندی و دکمه کپی، **فرمول ریاضی** (`$…$`، `$$…$$`، `\(…\)`، `\[…\]`) و **نمودار Mermaid**.
- **همگام‌سازی اسکرول** در حالت دوتایی — بر اساس جای واقعی هر بلوک، نه درصد صفحه.
- تم تیره/روشن، فونت، اندازه، فاصله خطوط، عرض متن، اعداد فارسی/انگلیسی (⚙)، و **حالت تمرکز** (Alt+Z).

**ورود متن**
- **پیست هر جای صفحه** (Ctrl+V)، کشیدن و رها کردن فایل.
- **دریافت خودکار کلیپ‌بورد** (📥): هر وقت به پنجره rtler برگردی، متن فارسی جدیدی که کپی کردی خودش اضافه میشه. با هر agent یا چتی کار می‌کنه. (بهترین حالت: Chrome یا `--app`؛ Firefox هر بار یه دکمه Paste نشون میده.)
- **ارسال از ترمینال**:
  ```bash
  wl-paste | rtler push
  some-command | rtler push -t "عنوان" -f md
  rtler push -k log -a < more.txt     # اضافه کردن به ته تب «log»
  ```
- **اتصال به Claude Code**: هر جواب فارسی Claude خودش توی rtler میاد (برای هر session یه تب، جواب‌ها پشت سر هم):
  ```bash
  ./rtler.py claude-hook install       # --all برای همه جواب‌ها، حتی انگلیسی
  ./rtler.py claude-hook uninstall
  ```
  این دستور یه `Stop` hook به `~/.claude/settings.json` اضافه می‌کنه (نسخه پشتیبان: `settings.json.rtler-backup`). وقتی rtler خاموشه، هیچ کاری نمی‌کنه.

**تمیزکاری**
- 🧹 **تمیزکاری**: حذف کدهای رنگی ترمینال، کادرها، علامت‌های ⏺/⎿ و تورفتگی مشترک.
- ↩ **چسباندن خطوط**: خط‌هایی که ترمینال وسط جمله شکسته رو به هم می‌چسبونه (به لیست، کد و جدول دست نمی‌زنه).

**مدیریت**
- تب‌ها: تغییر نام (دابل‌کلیک)، حذف با امکان برگرداندن، جابه‌جایی با کشیدن، تکثیر، **سنجاق کردن** (تب سنجاق‌شده با × یا «حذف بقیه» پاک نمیشه).
- **جستجو در همه تب‌ها** (Ctrl+K): با Enter به تب میره و موارد پیدا شده رو هایلایت می‌کنه.
- **تاریخچه نسخه‌ها** (Alt+H): هر چند دقیقه موقع ویرایش، و قبل از هر پاک کردن/جایگزینی، یه نسخه ذخیره میشه.
- خروجی: ذخیره فایل، کپی HTML (برای Google Docs/ایمیل)، **چاپ / PDF**.
- همه‌چیز توی `data/state.json` ذخیره میشه (و یه نسخه پشتیبان توی مرورگر).

### میانبرها

| کلید | کار |
|---|---|
| Ctrl+K | جستجو / رفتن سریع به تب |
| Alt+T / Alt+W | تب جدید / حذف تب |
| Alt+1…9، Alt+[ / ] | رفتن به تب |
| Alt+P | سنجاق کردن |
| Alt+M | Markdown ⇄ متن ساده |
| Alt+R | تغییر جهت |
| Alt+V | ویرایش / دوتایی / نمایش |
| Alt+H | تاریخچه نسخه‌ها |
| Alt+Z | حالت تمرکز |
| Alt+L | تم |

توی تب معمولی مرورگر بعضی میانبرهای Alt ممکنه مال خود مرورگر باشن؛ توی حالت `--app` همه کار می‌کنن.

## License

MIT © Amir Hossein Shahedi — see [LICENSE](LICENSE). Bundled libraries keep their own licenses ([static/vendor/README.md](static/vendor/README.md)).
