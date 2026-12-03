# No Hay Problema

Página del grupo: la banda, Mira Estigues, Comunidad, póker en vivo y los Pérez Awards.

- Sitio estático servido por Vercel (cada push a `main` se publica solo).
- Datos, cuentas, fotos y póker: Supabase (`supabase/` tiene el esquema; se aplica desde el SQL Editor).
- `app.js`: toda la lógica de la página · `sw.js`: notificaciones push · `index.html`: diseño y secciones.

La función de notificaciones (Edge Function `notify`) y sus claves privadas **no** están en este repo.
