# Cómo trabajar en este repo

- Sitio estático (sin build). Archivos servidos: `index.html`, `app.js`, `sw.js`, `site.webmanifest`, íconos, `img/`, `vendor/`.
- Publicar un cambio: commit + push a `main`, y después crear el deploy de producción en Vercel desde GitHub:
  team `team_x5HS1QKr6tKTpZl0RIPU1yyc`, proyecto `prj_C4RMsJQZ67lHuQWdMHEm02AMjtA7` (`nohayproblema`),
  `gitSource: {type: github, org: Mazanti590, repo: nohayproblema, ref: main}`, `target: production`.
  El proyecto NO está enlazado a Git, así que el push solo no publica: hay que crear el deploy.
- Verificar en https://nohayproblema.vercel.app después de cada deploy.
- Supabase (proyecto `yujckgbnjfdcrrfzfbip`): no hay conector; los cambios de SQL los corre el dueño en el SQL Editor.
  Esquema en `supabase/`. Las claves privadas de push NO van al repo (es público).
- Notificaciones: triggers en Supabase → `push_send` → pg_net POST a `/api/notify` (Vercel). La clave VAPID privada vive en
  `push_config.vapid_private` (Supabase) y viaja en cada pedido; `api/notify.js` solo acepta si corresponde a la pública.
- Tablas nuevas en este proyecto de Supabase NO reciben permisos solas: siempre incluir `grant select ... to anon, authenticated`.
- Módulos: `app.js` (núcleo, expone `window.NHP` con helpers y eventos `ready`/`render`/`pk:open`…), `chat.js` (grupo, privados, chat de mesas),
  `juegos.js` (música WebAudio, cámaras WebRTC con señalización por Supabase Realtime broadcast, cuenta regresiva, ruleta, blackjack, truco).
- Toda la lógica de juegos corre en Supabase (SQL en `supabase/03*.sql`): póker, blackjack, truco, ruleta. Probar con Postgres local antes de entregar.
- Hablar con el usuario en español rioplatense, pasos simples y concretos.
