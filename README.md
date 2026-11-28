# DCHC-Inv (Turso edition)

نسخة جديدة من برنامج الفواتير تقرأ البيانات من Turso عن طريق Worker على Cloudflare.

- `index.html`, `app.js`, `api.js`, `style.css`, `config.js` — الواجهة (GitHub Pages)
- الـ Worker وملفات قاعدة البيانات في مجلد `worker/` (لا يُنشر على Pages)

عنوان الـ API يُضبط في `config.js` (`DCHC_API_BASE`).
