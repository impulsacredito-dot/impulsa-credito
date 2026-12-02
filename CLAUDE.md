# Impulsa Crédito — guía para Claude

Web de Impulsa Crédito (impulsacredito.com), operada por PRIMEVISION CONSULTANCY S.A.C. (RUC 20611536195): efectivización de tarjetas de crédito con 1% de comisión y asesoría gratis de préstamos.

## Cómo trabajar con el dueño
- Responde siempre en español, en palabras simples: el dueño no es técnico.
- **Publicar = subir a `main`.** Vercel publica `main` en impulsacredito.com en menos de un minuto, con clientes reales. Antes de cada `git push` a `main`, pide confirmación explícita.
- No inventes datos legales, tasas, condiciones financieras ni cifras del negocio. Si falta un dato, pregúntalo.
- Nunca pruebes contra el Supabase real con escrituras (no crear, cambiar ni borrar datos de clientes). Para probar, usa páginas temporales en `.claude/` con el backend en modo `"local"` o con un Supabase simulado, y bórralas al terminar.
- Los cambios en Supabase (archivos `.sql`) los ejecuta el dueño en Supabase → SQL Editor; tú solo los preparas y explicas.
- No subas secretos a GitHub. Las claves de servidor van en Supabase → Edge Functions → Secrets.

## Mapa del proyecto
- Sitio estático (HTML + CSS + JS sin compilar) en Vercel con `cleanUrls` (`/asesoria` sirve `asesoria.html`).
- `js/config.js`: textos, comisión, montos, horario, WhatsApp, analítica. La conexión con Supabase está en `backend`.
- `js/app.js` + `app.html`: panel del cliente (`/app`). `js/cloud.js`: conexión del cliente con Supabase.
- `js/admin.js` + `admin.html`: panel del equipo (`/admin`). Roles: administrador, Soporte, Consulta; la seguridad real está en las políticas de Supabase.
- `js/cookies.js`: aviso de cookies; Google Analytics y Clarity cargan solo con consentimiento.
- `guias/` y `asesoria.html`: contenido de asesoría. `assets/ilustraciones/`: stickers SVG (se revisan en cada visita).
- `supabase-*.sql`: tablas, permisos y funciones. `supabase/functions/`: funciones de servidor (`enviar-reclamo`, `whatsapp-bot`).
- `vercel.json`: redirecciones y caché. Las imágenes de `/assets` se guardan 1 día en el navegador: para cambiar una, usa un nombre nuevo.

## Probar en local
- Servidor: `.claude/launch.json` → `python .claude/servidor.py 5173` (entiende las URLs limpias como Vercel).
- Revisa celular (375 px) y computadora, y que ninguna página se desborde a los costados.
