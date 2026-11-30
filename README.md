# תזכורות רייכמן

אפליקציית PWA שמרכזת את **מערכת השעות מהידיעון** ואת **ההגשות מ-Moodle**, ושולחת תזכורות לאייפון ולמחשב:

- תזכורות לפני הגשות ומבחנים, בזמנים שבוחרים (למשל 3 ימים, יום ו-3 שעות לפני).
- התראה על **שינויים**: שיעור שבוטל, שינוי חדר או שעה, מטלה או מבחן חדשים.
- סיכום בוקר: מה יש היום ומה מגיע השבוע.
- דחיית תזכורת וסימון "בוצע".
- קישור ICS אחד שמאחד הכול, ל-Outlook, ל-Google או ליומן האייפון.
- מותאמת לטלפון ולמחשב: באייפון סרגל טאבים למטה, ובמחשב תפריט צד ותצוגה שבועית ליד הרשימה.

## ניסיון מהיר: מצב הדגמה

בלי שום הגדרה, האפליקציה רצה עם נתונים לדוגמה:

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # בדיקות הליבה
```

## איך זה בנוי

```
אייפון / Windows (PWA)  ──►  Supabase
   ▲ Web Push                 • Postgres + RLS: מקורות, פריטים, הגדרות
   │                          • tick: רץ כל 5 דקות (pg_cron). מסנכרן מקורות כל 15 דקות,
   │                            מזהה שינויים ושולח התראות
   └──────────────────────────• feed: קישור ICS אישי ליומן
                                   │
                    ידיעון (ICS) ──┤
                    Moodle (ICS) ──┘
```

- `supabase/functions/_shared/core/` היא הליבה, ב-TypeScript נקי שרץ גם בדפדפן וגם ב-Deno:
  קריאת ICS (כולל חזרות שבועיות, שעון קיץ, ביטולים והזזות), סיווג פריטים, זיהוי שינויים, חישוב תזכורות ובניית ICS.
- `supabase/functions/tick`: הסנכרון וההתראות.
- `supabase/functions/feed`: היומן המאוחד.
- `src/`: ה-PWA (React).
- `public/sw.js`: Service Worker לעבודה בלי רשת ולקבלת התראות.

## הקמה (פעם אחת)

### 1. Supabase
1. יוצרים פרויקט ב-[supabase.com](https://supabase.com). התוכנית החינמית מספיקה.
2. מריצים את המיגרציה: מדביקים את `supabase/migrations/20261130000000_init.sql` ב-SQL Editor, או מריצים `supabase db push`.
3. **Authentication → Email Templates → Magic Link**: מוסיפים לתבנית את הקוד `{{ .Token }}`.
   באייפון, קישור במייל נפתח בספארי ולא באפליקציה שבמסך הבית, ולכן מתחברים עם קוד.
4. אחרי שנכנסים בפעם הראשונה: **Authentication → Sign In / Providers**, מכבים את "Allow new users to sign up".

### 2. מפתחות להתראות (VAPID)
```bash
npx web-push generate-vapid-keys
```

### 3. סודות ופריסת הפונקציות
```bash
supabase link --project-ref <PROJECT_REF>
supabase secrets set \
  VAPID_PUBLIC_KEY=<public> \
  VAPID_PRIVATE_KEY=<private> \
  VAPID_SUBJECT=mailto:<האימייל שלך> \
  TICK_SECRET=$(openssl rand -hex 24) \
  APP_URL=https://<כתובת האתר>/
supabase functions deploy tick
supabase functions deploy feed
```
(`supabase/config.toml` מגדיר ששתי הפונקציות בודקות את ההרשאה בעצמן.)

### 4. הפעלה כל 5 דקות
ב-SQL Editor, אחרי שמחליפים את שני הערכים:
```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;
select vault.create_secret('https://<PROJECT_REF>.supabase.co', 'project_url');
select vault.create_secret('<TICK_SECRET>', 'tick_secret');
select cron.schedule('runi-tick', '*/5 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/tick',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-tick-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'tick_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000);
$$);
```

### 5. פרסום האתר
הריפו פרטי. GitHub Pages מריפו פרטי דורש מנוי בתשלום (GitHub Pro), ויש שתי דרכים:

**א. Cloudflare Pages, Vercel או Netlify (חינם):** מחברים את הריפו. פקודת הבנייה: `npm run build`, תיקיית הפלט: `dist`. מגדירים שם את שלושת משתני `VITE_…` (רשומים בדרך ב, שלב 2).

**ב. GitHub Pages (עם GitHub Pro):**
1. ב-GitHub: **Settings → Pages → Source: GitHub Actions**.
2. **Settings → Secrets and variables → Actions → Variables** מוסיפים:
   `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (מ-Project Settings → API), `VITE_VAPID_PUBLIC_KEY`.
   שלושתם ערכים ציבוריים. הנתונים מוגנים בהתחברות וב-RLS.
3. כל push ל-`main` מריץ בדיקות, בונה ומפרסם (`.github/workflows/pages.yml`).

> **קישורי הידיעון ו-Moodle לא נכנסים לריפו**, גם כשהוא פרטי. מזינים אותם רק בהגדרות האפליקציה, והם נשמרים בחשבון שלך ב-Supabase.

## שימוש

### התקנה
- **אייפון** (iOS 16.4 ומעלה): פותחים את האתר בספארי ← שיתוף ← "הוספה למסך הבית" ← פותחים מהאייקון ← הגדרות ← "הפעלת התראות".
- **Windows**: פותחים ב-Edge או ב-Chrome ← סמל ההתקנה בשורת הכתובת ← הגדרות ← "הפעלת התראות".

כל מכשיר שבו מפעילים התראות מקבל את אותן תזכורות.

### חיבור מקורות (הגדרות ← מקורות ← הוספת מקור)
- **ידיעון**: הקישור שהידיעון נותן לסנכרון המערכת עם יומן Google (`https://yedion.runi.ac.il/yedion/fireflyweb.aspx?prgname=PublicHours&...`).
  אם הועתק עם `שם@` לפני הכתובת, האפליקציה מנקה את זה לבד.
- **Moodle**: יומן ← ייצוא יומן ← כל האירועים + "ימים אחרונים ובאים" ← קבלת כתובת יומן.

אם קישור מחזיר משהו שאינו יומן, השגיאה מופיעה ליד המקור בהגדרות.

## אבטחה
- כל טבלה מוגנת ב-Row Level Security, וכל משתמש רואה רק את הנתונים שלו.
- הקישורים האישיים (ידיעון, Moodle) נשמרים רק במסד הנתונים, לא בקוד.
- קישור היומן המאוחד מכיל טוקן אקראי של 48 תווים. מי שמחזיק בו רואה את המערכת.
- אם קישור דלף (למשל הודבק בצ'אט), כדאי לחדש אותו בידיעון ולעדכן בהגדרות.

## המשך
- **שלב 2, Moodle API**: טוקן מ"מפתחות אבטחה" כדי לדעת אם מטלה כבר הוגשה (ואז לא להזכיר), וגם ציונים והודעות.
- **שלב 3, Piazza**: הודעות מרצים ותשובות לשאלות שלך. ל-Piazza אין API רשמי, ולכן זה ייעשה דרך ממשק לא רשמי או דרך המיילים.
