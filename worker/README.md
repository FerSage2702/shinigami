# API состава (Cloudflare Worker)

Worker нужен только как защищённый посредник между страницей GitHub Pages и GitHub Contents API. Данные остаются в `data/members.json`; отдельная SQL-база не используется.

## 1. Создание Worker

1. Создай Worker в Cloudflare и загрузите содержимое `worker/index.js` (или разверни через Wrangler).
2. В `wrangler.toml` замени `SITE_ORIGIN` на точный origin сайта GitHub Pages (без пути).
3. В настройках Worker добавь **Secrets**:
   - `GITHUB_TOKEN` — fine-grained token только для репозитория `FerSage2702/shinigami` с разрешением Contents: Read and write.
   - `ADMIN_PASSWORD` — длинный уникальный пароль администратора.
   - `SESSION_SECRET` — случайная строка не менее 32 символов.
4. Разверни Worker и скопируй его URL.

Никогда не помещай GitHub token или пароль в HTML/JS репозитория.

## 2. Настройка сайта

В `sostav.js` укажи URL Worker в `ROSTER_API_URL` (без завершающего слеша), затем опубликуй изменения.

## 3. Данные

Список участников хранится в `data/members.json`. Перед включением новой системы перенеси туда текущие записи из старой базы Supabase. Пока файл содержит пустой массив-заглушку; не удаляй старую базу, пока не сверишь количество и поля участников.

## 4. Проверка

- GET `/members` должен возвращать массив.
- POST `/login` принимает пароль и выдаёт подписанный токен на 6 часов.
- POST/PUT/DELETE `/members` требуют этот токен.
- После успешного изменения Worker коммитит новый JSON в GitHub, а GitHub Pages публикует его как статический файл.

Worker ограничивает CORS указанным origin. Не используй короткий пароль и не включай в репозиторий секреты.
