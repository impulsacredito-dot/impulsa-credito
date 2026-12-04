/* =====================================================================
   Impulsa Crédito — Asistente de preguntas (arriba del botón de WhatsApp)
   =====================================================================
   Responde al instante las dudas más comunes usando SOLO los datos de
   js/config.js (comisión, montos, tiempos, preguntas frecuentes,
   horario, beneficios). Si no sabe algo, pasa la pregunta a un asesor
   por WhatsApp: nunca inventa respuestas.
   No usa inteligencia artificial de pago ni guarda conversaciones.
   ===================================================================== */
(function () {
  "use strict";
  if (window.__icChatbot) return;
  window.__icChatbot = true;

  var CFG = window.SITE_CONFIG || {};
  var P = CFG.platform || {}, C = CFG.contact || {}, BEN = CFG.beneficios || {}, CL = CFG.claims || {};
  var FAQ = (CFG.faq && CFG.faq.items) || [];
  var MIN = Number(P.minAmount || 1000), MAX = Number(P.maxAmount || 30000), PCT = Number(P.commissionPercent || 1);

  /* ---------- utilidades ---------- */
  function esc(t) { return String(t == null ? "" : t).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function sinTildes(t) { return String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); }
  function soles(n) { return "S/ " + Number(n).toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function solesCorto(n) { return "S/ " + Number(n).toLocaleString("es-PE", { maximumFractionDigits: 0 }); }
  function pct(n) { return (Math.round(Number(n) * 100) / 100) + "%"; }
  function wa(msg) { return "https://wa.me/" + (C.whatsapp || "") + "?text=" + encodeURIComponent(msg || C.defaultMessage || "Hola Impulsa Crédito"); }
  function faq(palabra) {
    var p = sinTildes(palabra);
    for (var i = 0; i < FAQ.length; i++) if (sinTildes(FAQ[i].q).indexOf(p) >= 0) return FAQ[i].a;
    return "";
  }
  function evento(nombre, datos) { try { if (window.ICCookies && ICCookies.evento) ICCookies.evento(nombre, datos || {}); } catch (e) {} }
  var raiz = (function () { var s = document.currentScript && document.currentScript.src; return s ? s.replace(/js\/chatbot\.js.*$/, "") : "/"; })();

  /* ---------- lo que sabe responder ---------- */
  var TEMAS = [
    { id: "comision", chip: "¿Cuánto cobran?", claves: ["comision", "cobran", "cobra", "cuesta", "costo", "precio", "porcentaje", "tarifa", "interes", "cuanto me queda", "descuentan"],
      resp: function () {
        return esc(faq("comisión") || ("La comisión es el " + pct(PCT) + " del monto.")) +
          (BEN.vip ? "<br><br>🎁 Y si operas seguido o nos recomiendas, pagas menos: hasta " + pct(BEN.vip) + " como cliente VIP." : "");
      }, sigue: ["simular", "montos", "beneficios"] },
    { id: "montos", chip: "¿Cuánto puedo efectivizar?", claves: ["minimo", "maximo", "cuanto puedo", "monto", "limite", "hasta cuanto", "desde cuanto", "poco dinero"],
      resp: function () { return esc(faq("cuánto puedo") || ("Desde " + solesCorto(MIN) + " hasta " + solesCorto(MAX) + " por operación.")); }, sigue: ["simular", "comision", "tiempo"] },
    { id: "tiempo", chip: "¿Cuándo recibo el dinero?", claves: ["cuando recibo", "demora", "tarda", "tiempo", "rapido", "mismo dia", "cuando llega", "deposito", "cuanto demora", "horas"],
      resp: function () { return esc(faq("recibo el dinero") || ("Te depositamos " + (P.depositTimeLong || "el mismo día") + ".")); }, sigue: ["cobro", "requisitos", "asesor"] },
    { id: "requisitos", chip: "¿Qué necesito?", claves: ["necesito", "requisito", "documento", "dni", "empezar", "registr", "carne", "extranjer", "como empiezo", "como hago"],
      resp: function () {
        return esc(faq("necesito") || "Tu DNI, una tarjeta de crédito con línea disponible y una cuenta a tu nombre.") +
          '<br><br><a class="icb-link" href="' + raiz + 'registro">Crear mi cuenta gratis ›</a>';
      }, sigue: ["pasos", "seguro", "montos"] },
    { id: "pasos", chip: "¿Cómo funciona?", claves: ["como funciona", "pasos", "proceso", "que es efectivizar", "que significa", "efectivizar", "explica"],
      resp: function () {
        return esc(faq("significa")) + "<br><br><b>Así de simple:</b><ol><li>Te registras y subes tu DNI y una selfie con tu DNI.</li><li>Registras tu tarjeta y la cuenta donde recibirás el dinero.</li>" +
          "<li>Creas tu operación y pagas con tu tarjeta por link de pago o POS.</li><li>Te depositamos " + esc(P.depositTimeLong || "el mismo día") + ".</li></ol>";
      }, sigue: ["requisitos", "comision", "cobro"] },
    { id: "cobro", chip: "¿Cómo me cobran?", claves: ["como me cobran", "pos", "link de pago", "como pago", "cobro", "clave", "cvv", "tarjeta fisica", "me piden"],
      resp: function () { return esc(faq("cómo me cobran")); }, sigue: ["seguro", "tiempo", "asesor"] },
    { id: "seguro", chip: "¿Es seguro?", claves: ["seguro", "confiable", "estafa", "fraude", "seguridad", "legal", "ruc", "formal", "empresa", "confianza", "real"],
      resp: function () {
        return esc(faq("es seguro")) + (CL.company ? "<br><br>Somos <b>" + esc(CL.company) + "</b>" + (CL.ruc ? ", RUC " + esc(CL.ruc) : "") + ". Tenemos " +
          '<a class="icb-link" href="' + raiz + 'reclamaciones">Libro de Reclamaciones</a>.' : "");
      }, sigue: ["cobro", "requisitos", "asesor"] },
    { id: "tarjetas", chip: "¿Qué tarjetas aceptan?", claves: ["visa", "mastercard", "american", "amex", "diners", "que tarjeta", "banco", "bcp", "interbank", "bbva", "scotiabank", "banbif", "ripley", "falabella", "oh", "caja", "financiera"],
      resp: function () {
        var marcas = (P.cardBrands || []).join(", ");
        return "Aceptamos " + esc(marcas || "Visa, Mastercard, American Express y Diners") + " de cualquier banco, caja o financiera del Perú, siempre que la tarjeta esté a tu nombre y tenga línea disponible.";
      }, sigue: ["comision", "montos", "requisitos"] },
    { id: "cuenta", chip: "¿A qué cuenta depositan?", claves: ["cuenta", "otro banco", "tercero", "a nombre", "yape", "plin", "interbancaria", "cci"],
      resp: function () { return "Depositamos al banco que prefieras, <b>siempre que la cuenta esté a tu nombre</b>. No hacemos depósitos a terceros. Puedes guardar varias cuentas en tu panel y elegir una en cada operación."; },
      sigue: ["tiempo", "requisitos"] },
    { id: "asesoria", chip: "Asesoría de préstamos", claves: ["prestamo", "credito", "asesoria", "hipotecario", "vehicular", "negocio", "pyme", "financiamiento", "me presten", "prestan"],
      resp: function () {
        return "Además de efectivizar tarjetas, te <b>asesoramos</b> para conseguir tu préstamo personal, hipotecario, vehicular o para tu negocio con entidades del sistema financiero. Nosotros no prestamos: te ayudamos a elegir y presentar tu solicitud." +
          '<br><br><a class="icb-link" href="' + raiz + 'asesoria">Ver la asesoría ›</a>';
      }, sigue: ["asesor_prestamo", "horario"] },
    { id: "beneficios", chip: "Beneficios y recomendados", claves: ["beneficio", "promocion", "promo", "descuento", "recomend", "referid", "codigo", "frecuente", "vip", "amigo", "rebaja"],
      resp: function () {
        if (!BEN.vip) return "Pronto tendremos beneficios para clientes frecuentes. Pregúntale a un asesor por WhatsApp.";
        return "Mientras más operas, menos pagas:<ul><li><b>Frecuente</b> (" + BEN.frecOps + " operaciones o " + BEN.frecRef + " amigo recomendado que operó): " + pct(BEN.frecuente) + "</li>" +
          "<li><b>VIP</b> (" + BEN.vipOps + " operaciones o " + BEN.vipRef + " amigos recomendados): " + pct(BEN.vip) + "</li></ul>" +
          "Si te registras con el código de un amigo, tu primera operación paga " + pct(BEN.bienvenida) + ". Tu propio código está en tu panel, en <b>Mis Beneficios</b>.";
      }, sigue: ["requisitos", "comision"] },
    { id: "horario", chip: "Horario de atención", claves: ["horario", "atienden", "hora", "abierto", "sabado", "domingo", "feriado", "atencion", "oficina", "direccion", "donde estan", "ubicados"],
      resp: function () {
        function punto(t) { t = String(t || "").trim(); return /\.$/.test(t) ? t : t + "."; }
        return "Te atendemos <b>" + esc(C.hoursLabel || "de lunes a sábado") + "</b>" + (/\.$/.test(C.hoursLabel || "") ? "" : ".") + " Verificamos documentos y tarjetas de " + esc(punto(P.verificationHours || "lunes a sábado")) +
          "<br><br>Todo el proceso es 100% digital, desde tu celular: no necesitas ir a una oficina." +
          (C.address ? " Nuestra dirección es " + esc(punto(C.address)) : "") + " Este asistente responde a cualquier hora.";
      }, sigue: ["asesor", "tiempo"] },
    { id: "reclamo", chip: "Libro de Reclamaciones", claves: ["reclamo", "queja", "libro", "denuncia", "problema con", "no me depositaron", "no llego"],
      resp: function () {
        return "Sentimos el inconveniente. Para revisarlo rápido escríbenos por WhatsApp con tu código de operación. Si prefieres dejar un reclamo formal, usa nuestro " +
          '<a class="icb-link" href="' + raiz + 'reclamaciones">Libro de Reclamaciones</a>.';
      }, sigue: ["asesor"] },
    { id: "asesor", chip: "Hablar con un asesor", claves: ["asesor", "humano", "persona", "whatsapp", "hablar", "llamar", "contacto", "telefono", "numero", "correo", "atiendan"],
      resp: function () {
        return "Claro. Un asesor te atiende por WhatsApp " + esc(C.hoursLabel ? "(" + C.hoursLabel + ")" : "") + ".<br><br>" +
          '<a class="icb-wa" target="_blank" rel="noopener" href="' + esc(wa(C.defaultMessage)) + '">Escribir por WhatsApp</a>' +
          (C.email ? '<br><span class="icb-sub">O al correo ' + esc(C.email) + "</span>" : "");
      }, sigue: [] },
    { id: "asesor_prestamo", chip: "Quiero asesoría", claves: [],
      resp: function () {
        return "Perfecto. Cuéntale a un asesor qué préstamo buscas y te orientamos sin compromiso.<br><br>" +
          '<a class="icb-wa" target="_blank" rel="noopener" href="' + esc(wa(C.asesoriaMessage)) + '">Pedir asesoría por WhatsApp</a>';
      }, sigue: [] },
    { id: "simular", chip: "Simular un monto", claves: ["simula", "calcula", "cuanto recibo", "si saco", "si efectivizo"],
      resp: function () { return "Escríbeme el monto que quieres efectivizar (por ejemplo <b>3000</b>) y te digo cuánto recibes."; }, sigue: [] }
  ];
  var porId = {}; TEMAS.forEach(function (t) { porId[t.id] = t; });
  var INICIO = ["comision", "simular", "requisitos", "seguro"];

  /* entiende montos escritos de muchas formas: 3000, 3,000, S/ 3 000, 3k, 3 mil */
  function leerMonto(t) {
    var s = sinTildes(t).replace(/s\/\.?/g, " ");
    var m = s.match(/(\d{1,3}(?:[.,\s]\d{3})+|\d+(?:[.,]\d+)?)\s*(k|mil)?\b/);
    if (!m) return null;
    var n = Number(m[1].replace(/[.,\s](?=\d{3}\b)/g, "").replace(",", "."));
    if (m[2]) n *= 1000;
    return isFinite(n) && n > 0 ? n : null;
  }
  function simular(n) {
    if (n < MIN) return "El monto mínimo por operación es <b>" + solesCorto(MIN) + "</b>. ¿Quieres simular " + solesCorto(MIN) + " o más?";
    if (n > MAX) return "El máximo por operación es <b>" + solesCorto(MAX) + "</b>. Si necesitas más, puedes hacer varias operaciones o usar más de una tarjeta.";
    var com = Math.round(n * PCT) / 100;
    return "Si efectivizas <b>" + soles(n) + "</b>:<div class=\"icb-calc\"><span>Comisión (" + pct(PCT) + ")</span><b>- " + soles(com) + "</b>" +
      "<span>Recibes en tu cuenta</span><b class=\"icb-verde\">" + soles(n - com) + "</b></div>" +
      "Te depositamos " + esc(P.depositTimeLong || "el mismo día") + "." + (BEN.vip ? " Como cliente VIP pagarías solo " + soles(Math.round(n * BEN.vip) / 100) + " de comisión." : "");
  }
  function entender(texto) {
    var t = " " + sinTildes(texto) + " ";
    var monto = leerMonto(texto);
    if (monto && (monto >= 50 || /efectiv|recib|saco|simul|soles|s\//.test(t))) return { html: simular(monto), sigue: ["requisitos", "tiempo", "asesor"], tema: "simulacion" };
    if (/^\s*(hola|buenas|buenos|buen dia|hey|ola|saludos)\b/.test(t.trim())) return { html: "¡Hola! 😊 ¿En qué te ayudo?", sigue: INICIO, tema: "saludo" };
    if (/\b(gracias|genial|perfecto|listo|ok|okay|chevere|excelente)\b/.test(t)) return { html: "¡Con gusto! Si tienes otra duda, aquí estoy. 💚", sigue: ["requisitos", "asesor"], tema: "gracias" };
    var mejor = null, puntos = 0;
    TEMAS.forEach(function (tema) {
      var p = 0;
      tema.claves.forEach(function (c) { if (t.indexOf(c) >= 0) p += c.length > 6 ? 2 : 1; });
      if (p > puntos) { puntos = p; mejor = tema; }
    });
    if (mejor) return { html: mejor.resp(), sigue: mejor.sigue, tema: mejor.id };
    return { html: "No tengo esa respuesta exacta 🤔, pero un asesor te ayuda por WhatsApp.<br><br>" +
      '<a class="icb-wa" target="_blank" rel="noopener" href="' + esc(wa("Hola Impulsa Crédito, tengo una consulta: " + texto)) + '">Preguntar a un asesor</a>', sigue: INICIO.slice(0, 4), tema: "sin_respuesta" };
  }

  /* ---------- estilos ---------- */
  var css =
    ".icb-boton{position:fixed;right:28px;bottom:calc(94px + env(safe-area-inset-bottom, 0px));z-index:301;width:50px;height:50px;border-radius:50%;border:0;cursor:pointer;display:grid;place-items:center;" +
      "background:#fff;color:#16a34a;border:1px solid #dcfce7;box-shadow:0 10px 26px -8px rgba(11,15,13,.5),0 0 0 4px rgba(34,197,94,.12);transition:transform .2s ease;}" +
    ".icb-boton:hover{transform:translateY(-2px) scale(1.04);}" +
    ".icb-boton:focus-visible{outline:3px solid #22c55e;outline-offset:3px;}" +
    ".icb-boton svg{width:24px;height:24px;}" +
    ".icb-boton .icb-punto{position:absolute;top:2px;right:2px;width:12px;height:12px;border-radius:50%;background:#22c55e;border:2px solid #fff;}" +
    ".icb-globo{position:fixed;right:88px;bottom:calc(100px + env(safe-area-inset-bottom, 0px));z-index:301;max-width:230px;background:#fff;color:#0f1512;border-radius:14px 14px 4px 14px;padding:10px 30px 10px 12px;" +
      "font:600 .82rem/1.4 Montserrat,system-ui,sans-serif;box-shadow:0 12px 30px -10px rgba(11,15,13,.35);border:1px solid #e6ece8;cursor:pointer;animation:icbEntra .35s ease;}" +
    ".icb-globo button{position:absolute;top:4px;right:6px;border:0;background:none;font-size:1rem;cursor:pointer;color:#8a978f;line-height:1;}" +
    ".icb-panel{position:fixed;right:24px;bottom:96px;z-index:302;width:350px;max-width:calc(100vw - 32px);height:min(520px,calc(100vh - 130px));display:flex;flex-direction:column;" +
      "background:#fff;border-radius:20px;border:2px solid #16a34a;overflow:hidden;font-family:Montserrat,system-ui,sans-serif;animation:icbEntra .25s ease;" +
      "box-shadow:0 0 0 5px rgba(34,197,94,.22),0 30px 70px -14px rgba(0,0,0,.6);}" +
    ".icb-panel[hidden]{display:none !important;}" +
    "@keyframes icbEntra{from{opacity:0;transform:translateY(10px);}to{opacity:1;transform:none;}}" +
    ".icb-cab{display:flex;align-items:center;gap:10px;padding:12px 12px 12px 14px;background:linear-gradient(135deg,#15803d,#22c55e);color:#fff;}" +
    ".icb-cab img{width:32px;height:32px;border-radius:9px;background:#fff;padding:5px;object-fit:contain;}" +
    ".icb-cab div{flex:1;min-width:0;}.icb-cab b{display:block;font-size:.92rem;color:#fff;}" +
    ".icb-cab small{font-size:.7rem;color:rgba(255,255,255,.88);display:flex;align-items:center;gap:5px;}" +
    ".icb-cab small i{width:6px;height:6px;border-radius:50%;background:#bbf7d0;display:inline-block;box-shadow:0 0 0 2px rgba(255,255,255,.25);}" +
    ".icb-accion{width:34px;height:34px;border-radius:50%;border:0;background:rgba(255,255,255,.18);color:#fff;cursor:pointer;display:grid;place-items:center;flex:none;text-decoration:none;transition:background .15s;}" +
    ".icb-accion:hover{background:rgba(255,255,255,.3);}" +
    ".icb-accion.wa{background:#fff;color:#128c7e;}.icb-accion.wa:hover{background:#ecfdf5;}" +
    ".icb-accion:focus-visible{outline:2px solid #fff;outline-offset:2px;}" +
    ".icb-accion svg{width:17px;height:17px;}" +
    ".icb-cuerpo{flex:1;overflow-y:auto;padding:14px;background:#f1f5f2;display:flex;flex-direction:column;gap:10px;}" +
    ".icb-msg{max-width:88%;padding:10px 13px;border-radius:16px;font-size:.84rem;line-height:1.5;word-wrap:break-word;}" +
    ".icb-msg.bot{background:#fff;color:#1d2a23;border:1px solid #e6ece8;border-bottom-left-radius:5px;align-self:flex-start;}" +
    ".icb-msg.yo{background:#16a34a;color:#fff;border-bottom-right-radius:5px;align-self:flex-end;}" +
    ".icb-msg ol,.icb-msg ul{margin:6px 0 0;padding-left:18px;}.icb-msg li{margin:2px 0;}" +
    ".icb-link{color:#15803d;font-weight:700;}" +
    ".icb-wa{display:inline-block;background:#25d366;color:#fff !important;font-weight:700;padding:8px 14px;border-radius:999px;text-decoration:none;}" +
    ".icb-sub{font-size:.74rem;color:#6b7a72;}" +
    ".icb-calc{display:grid;grid-template-columns:1fr auto;gap:4px 10px;margin:8px 0;padding:10px 12px;border-radius:12px;background:#f0fdf4;border:1px solid #bbf7d0;font-size:.82rem;}" +
    ".icb-verde{color:#15803d;font-size:.95rem;}" +
    ".icb-chips{display:flex;flex-wrap:wrap;gap:6px;align-self:flex-start;}" +
    ".icb-chip{border:1px solid #e1e8e3;background:#fff;color:#1d2a23;font:600 .74rem Montserrat,system-ui,sans-serif;padding:6px 11px;border-radius:999px;cursor:pointer;transition:border-color .15s,color .15s;}" +
    ".icb-chip:hover{border-color:#22c55e;color:#15803d;}" +
    ".icb-escribe{align-self:flex-start;background:#fff;border:1px solid #e6ece8;border-radius:16px;padding:10px 14px;display:flex;gap:4px;}" +
    ".icb-escribe i{width:6px;height:6px;border-radius:50%;background:#93a19a;animation:icbPunto 1s infinite;}" +
    ".icb-escribe i:nth-child(2){animation-delay:.15s;}.icb-escribe i:nth-child(3){animation-delay:.3s;}" +
    "@keyframes icbPunto{0%,60%,100%{opacity:.3;transform:none;}30%{opacity:1;transform:translateY(-3px);}}" +
    ".icb-pie{display:flex;gap:8px;padding:10px;border-top:1px solid #e6ece8;background:#fff;}" +
    ".icb-pie input{flex:1;min-width:0;border:1px solid #dfe6e1;border-radius:999px;padding:10px 14px;font:500 .86rem Montserrat,system-ui,sans-serif;outline:none;}" +
    ".icb-pie input:focus{border-color:#22c55e;box-shadow:0 0 0 3px rgba(34,197,94,.15);}" +
    ".icb-pie button{width:42px;height:42px;border-radius:50%;border:0;background:#16a34a;color:#fff;cursor:pointer;display:grid;place-items:center;flex:none;}" +
    ".icb-aviso{font-size:.64rem;color:#a3b0a9;text-align:center;padding:0 12px 8px;background:#fff;}" +
    "@media (max-width:560px){.icb-globo{max-width:190px;}" +
      ".icb-panel{right:8px;left:8px;bottom:calc(8px + env(safe-area-inset-bottom, 0px));width:auto;max-width:none;height:min(72vh,560px);height:min(72dvh,560px);}}" +
    "@media (prefers-reduced-motion:reduce){.icb-panel,.icb-globo{animation:none;}.icb-escribe i{animation:none;}}" +
    "@media print{.icb-boton,.icb-globo,.icb-panel{display:none !important;}}";
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  var ICONO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 11.6c0 4-3.8 7.2-8.5 7.2-1 0-2-.15-2.9-.42L4 20l1.5-3.4C4.1 15.3 3.5 13.5 3.5 11.6c0-4 3.8-7.2 8.5-7.2s8.5 3.2 8.5 7.2z"/><path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01" stroke-width="2.6"/></svg>';
  var WA_ICO = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2C6.48 2 2 6.48 2 12c0 1.85.5 3.58 1.36 5.07L2 22l5.05-1.32A9.94 9.94 0 0 0 12 22c5.52 0 10-4.48 10-10S17.52 2 12 2zm5.2 14.06c-.22.62-1.28 1.18-1.77 1.23-.47.05-.91.22-3.07-.64-2.6-1.02-4.24-3.68-4.37-3.85-.13-.17-1.04-1.38-1.04-2.64s.66-1.87.9-2.13c.23-.25.5-.32.67-.32h.48c.15 0 .36-.06.56.43.22.5.73 1.75.8 1.88.06.13.1.28.02.45-.08.17-.13.28-.25.43l-.38.44c-.13.13-.26.27-.11.52.15.25.65 1.07 1.4 1.74.96.85 1.77 1.12 2.02 1.24.25.13.4.11.54-.06.15-.17.62-.72.79-.97.17-.25.33-.21.56-.13.23.08 1.45.69 1.7.81.25.13.41.19.48.29.06.11.06.6-.16 1.22z"/></svg>';
  var CERRAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  var ENVIAR = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6"/></svg>';

  /* ---------- botón y globo de bienvenida ---------- */
  var boton = document.createElement("button");
  boton.type = "button"; boton.className = "icb-boton";
  boton.setAttribute("aria-label", "Abrir el asistente de preguntas"); boton.setAttribute("aria-expanded", "false");
  boton.innerHTML = ICONO + '<span class="icb-punto" aria-hidden="true"></span>';
  document.body.appendChild(boton);

  var globo = null;
  function quitarGlobo() { if (globo) { globo.remove(); globo = null; } }
  var yaSaludo = false;
  try { yaSaludo = sessionStorage.getItem("icb_saludo") === "1"; } catch (e) {}
  // el saludo espera a que el cliente cierre el aviso de cookies (si no, quedaría tapado)
  function avisoCookiesAbierto() { var c = document.getElementById("ckCaja"); return !!(c && c.getClientRects().length && c.isConnected); }
  if (!yaSaludo) {
    setTimeout(function saludar() {
      if (panel || globo) return;
      if (avisoCookiesAbierto()) { setTimeout(saludar, 4000); return; }
      globo = document.createElement("div");
      globo.className = "icb-globo"; globo.setAttribute("role", "status");
      globo.innerHTML = "¿Tienes dudas? Te respondo al instante 👋<button type=\"button\" aria-label=\"Cerrar mensaje\">×</button>";
      globo.addEventListener("click", function (e) { if (e.target.tagName === "BUTTON") { quitarGlobo(); return; } abrir(); });
      document.body.appendChild(globo);
      try { sessionStorage.setItem("icb_saludo", "1"); } catch (e) {}
      setTimeout(quitarGlobo, 12000);
    }, 9000);
  }

  /* ---------- panel de conversación ---------- */
  var panel = null, cuerpo = null, campo = null, empezado = false;
  function abrir() {
    quitarGlobo();
    var punto = boton.querySelector(".icb-punto"); if (punto) punto.remove();
    if (panel) { panel.hidden = false; boton.setAttribute("aria-expanded", "true"); campo.focus(); return; }
    panel = document.createElement("div");
    panel.className = "icb-panel"; panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", "Asistente");
    panel.innerHTML =
      '<div class="icb-cab"><img src="' + esc(raiz + ((CFG.brand && (CFG.brand.iconDark || CFG.brand.icon)) || "assets/logo-icon-dark.png")) + '" alt=""><div><b>Asistente</b><small><i></i>En línea</small></div>' +
        '<a class="icb-accion wa" target="_blank" rel="noopener" href="' + esc(wa(C.defaultMessage)) + '" title="Hablar con un asesor por WhatsApp" aria-label="Hablar con un asesor por WhatsApp">' + WA_ICO + "</a>" +
        '<button type="button" class="icb-accion icb-cerrar" title="Cerrar" aria-label="Cerrar el asistente">' + CERRAR + "</button></div>" +
      '<div class="icb-cuerpo" aria-live="polite"></div>' +
      '<form class="icb-pie" autocomplete="off"><input type="text" maxlength="300" placeholder="Escribe tu pregunta…" aria-label="Escribe tu pregunta"><button type="submit" aria-label="Enviar">' + ENVIAR + "</button></form>" +
      '<div class="icb-aviso">Respuestas automáticas · para operar te atiende una persona</div>';
    document.body.appendChild(panel);
    cuerpo = panel.querySelector(".icb-cuerpo"); campo = panel.querySelector("input");
    panel.querySelector(".icb-cerrar").addEventListener("click", cerrar);
    panel.querySelector("form").addEventListener("submit", function (e) {
      e.preventDefault();
      var t = campo.value.trim(); if (!t) return;
      campo.value = ""; preguntar(t, null);
    });
    panel.addEventListener("keydown", function (e) { if (e.key === "Escape") cerrar(); });
    boton.setAttribute("aria-expanded", "true");
    if (!empezado) {
      empezado = true;
      decir("¡Hola! 👋 Soy el asistente de <b>" + esc((CFG.brand && CFG.brand.name) || "Impulsa Crédito") + "</b>. Te ayudo con tus dudas sobre efectivizar tu tarjeta de crédito y la asesoría de préstamos.<br><br>También puedo calcular cuánto recibes: escríbeme un monto, por ejemplo <b>5000</b>.", INICIO, 0);
      evento("chatbot_abierto", { pagina: location.pathname });
    }
    setTimeout(function () { campo.focus(); }, 60);
  }
  function cerrar() { if (!panel) return; panel.hidden = true; boton.setAttribute("aria-expanded", "false"); boton.focus(); }
  boton.addEventListener("click", function () { if (panel && !panel.hidden) cerrar(); else abrir(); });

  function bajar() { cuerpo.scrollTop = cuerpo.scrollHeight; }
  function burbuja(html, quien) {
    var d = document.createElement("div");
    d.className = "icb-msg " + quien; d.innerHTML = html;
    cuerpo.appendChild(d); bajar();
    return d;
  }
  function chips(ids) {
    var viejos = cuerpo.querySelectorAll(".icb-chips"); viejos.forEach(function (c) { c.remove(); });
    ids = (ids || []).filter(function (id) { return porId[id]; });
    if (!ids.length) return;
    var c = document.createElement("div"); c.className = "icb-chips";
    ids.forEach(function (id) {
      var b = document.createElement("button"); b.type = "button"; b.className = "icb-chip"; b.textContent = porId[id].chip;
      b.addEventListener("click", function () { preguntar(porId[id].chip, id); });
      c.appendChild(b);
    });
    cuerpo.appendChild(c); bajar();
  }
  function decir(html, sigue, espera) {
    var e = document.createElement("div"); e.className = "icb-escribe"; e.setAttribute("aria-hidden", "true"); e.innerHTML = "<i></i><i></i><i></i>";
    cuerpo.appendChild(e); bajar();
    setTimeout(function () { e.remove(); burbuja(html, "bot"); chips(sigue); }, espera == null ? 550 : espera);
  }
  function preguntar(texto, id) {
    var viejos = cuerpo.querySelectorAll(".icb-chips"); viejos.forEach(function (c) { c.remove(); });
    burbuja(esc(texto), "yo");
    var r = id ? { html: porId[id].resp(), sigue: porId[id].sigue, tema: id } : entender(texto);
    evento("chatbot_pregunta", { tema: r.tema });
    decir(r.html, (r.sigue || []).filter(function (s) { return s !== "asesor"; }).slice(0, 2));
  }
})();
