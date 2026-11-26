# Statik demo

claude.ai artifact sifatida e'lon qilinadi. Ma'lumot fayllarini yaratish:

    npx esbuild src/ai/intent.ts --bundle --format=iife --global-name=SayyohIntent --minify --outfile=demo/intent.js
    python3 scripts/export_demo.py demo ~/osm/regions

AI yordamchi (Claude), sharhlar (db) va rasm/video yuklash (assets) faqat claude.ai ichida ishlaydi; tashqarida qoidaga asoslangan qidiruvga o'tadi.
