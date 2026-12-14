/* =====================================================================
   IMPULSA CRÉDITO — Panel del equipo (diseño empresarial)
   =====================================================================
   Menú lateral:
     General       Dashboard · Por revisar · Clientes · Operaciones
     Análisis      Reportes
     Administración (solo el administrador)  Equipo y accesos · Auditoría

   Roles:
   · ADMINISTRADOR (el dueño): ve todo, aprueba, marca depósitos,
     descarga Excel y administra al equipo.
   · SOPORTE (trabajadores de confianza): como Consulta, y además ve
     las fotos del DNI, la selfie y las tarjetas.
   · CONSULTA (trabajadores): ve clientes y operaciones para atender,
     sin fotos.
   Soporte y Consulta no pueden cambiar nada y reciben las cuentas, los
   celulares y los correos ocultos.

   SEGURIDAD: la protección vive en Supabase (supabase-admin.sql,
   supabase-equipo-consulta.sql y supabase-equipo-soporte.sql). Aquí
   solo se esconden los botones que un usuario no podría usar: aunque
   los forzara, el servidor lo rechaza.
   ===================================================================== */
(function () {
  "use strict";

  var CFG = window.SITE_CONFIG || {};
  var B = CFG.backend || {};
  var base = (B.supabaseUrl || "").replace(/\/+$/, "");
  var KEY = B.supabaseAnonKey || "";
  var BUCKET = B.bucket || "documentos";
  var SES = "ic_admin_sesion_v1";
  var POR_PAGINA = 25;

  var sesion = null, rol = null;
  var perfil = { nombre: "", puesto: "", avatar: null, disponible: false };
  var datos = { pendientes: [], clientes: [], ops: [], docs: [], tarjetas: [], historial: [], porId: {}, atencion: {}, reclamos: [] };
  var hay = { notas: false, historial: false, atencion: false, reclamos: false };

  /* estado de cada pantalla */
  var vista = "inicio";
  var dash = { rango: { clave: "mes" }, gran: "auto", metrica: "monto" };
  var pend = { tipo: "todo", paso: null, proc: null, pag: 1 };
  var cli = { q: "", filtro: "todos", orden: "registro", dir: -1, pag: 1 };
  var ops = { q: "", filtro: "todas", orden: "fecha", dir: -1, pag: 1, rango: { clave: "todo" } };
  var rep = { rango: { clave: "mes" }, agrupar: "auto", metrica: "monto" };
  var fic = { id: null };
  var eq = { lista: null, error: null };
  var aud = { filtro: "todo", pag: 1, rango: { clave: "todo" } };
  var recl = { filtro: "pendientes", pag: 1 };

  var cacheFotos = {}, ocupado = false, graficos = [];
  var recienCreadas = {};   // cuentas creadas en esta sesión (por si hay que reintentar)
  var eqReloj = null;       // refresca el estado de conexión mientras se ve "Equipo"

  function $(id) { return document.getElementById(id); }
  function esc(s) { return window.IC ? IC.esc(s) : String(s == null ? "" : s); }
  /* esConsulta: cualquier trabajador (Consulta, Soporte o Verificador): lee los datos
     por consulta_datos() y no escribe directo en las tablas. El Verificador aprueba y
     rechaza solo con la función verificar_decidir(), que revisa su rol en el servidor. */
  /* Puestos y permisos. La protección real está en Supabase (supabase-equipo-roles.sql):
     aquí solo se muestran los botones que cada puesto puede usar. */
  var PERMISOS = {
    supervisor:   ["ver_fotos", "ver_contacto", "ver_cuentas", "revisar", "cobrar", "pagar", "notas", "ver_reclamos", "gestionar_reclamos", "auditoria", "exportar", "registrar_ops"],
    verificador:  ["ver_fotos", "ver_contacto", "revisar", "cobrar", "notas", "ver_reclamos", "gestionar_reclamos", "registrar_ops"],
    tesoreria:    ["ver_contacto", "ver_cuentas", "cobrar", "pagar", "notas", "exportar", "registrar_ops"],
    soporte:      ["ver_contacto", "notas", "ver_reclamos", "gestionar_reclamos", "registrar_ops"],
    cumplimiento: ["ver_fotos", "ver_contacto", "ver_cuentas", "ver_reclamos", "auditoria", "exportar"],
    consulta:     []
  };
  var permisos = [];
  function esConsulta() { return !!rol && rol !== "admin"; }
  function esAdmin() { return rol === "admin"; }
  function puede(x) { return esAdmin() || permisos.indexOf(x) >= 0; }
  function puedeRevisar() { return puede("revisar"); }
  function verFotos() { return puede("ver_fotos"); }
  function verContacto() { return puede("ver_contacto"); }
  var NOMBRE_ROL = { admin: "Administrador", supervisor: "Supervisor", verificador: "Verificación", tesoreria: "Tesorería", soporte: "Atención al cliente", cumplimiento: "Cumplimiento", consulta: "Consulta", cliente: "Cliente", sistema: "Sistema" };
  var DESC_ROL = {
    supervisor: "Segundo al mando: todo, menos manejar al equipo y eliminar clientes.",
    verificador: "Revisa identidades y tarjetas, confirma pagos y atiende a los clientes.",
    tesoreria: "Confirma los pagos, hace los depósitos y los registra con su N° de operación.",
    soporte: "Responde a los clientes y atiende reclamos.",
    cumplimiento: "Revisa todo y la auditoría, sin cambiar nada.",
    consulta: "Solo mira, con los datos sensibles ocultos."
  };
  function dinero(n) { return IC.money(n); }
  function plural(n, uno, varios) { return n + " " + (n === 1 ? uno : varios); }

  /* ======================= fechas ======================= */
  function fecha(d) { return d ? new Date(d).toLocaleDateString("es-PE", { day: "2-digit", month: "short", year: "numeric" }) : "—"; }
  function fechaHora(d) { return d ? IC.fmtDateTime(new Date(d)) : "—"; }
  function hace(d) {
    if (!d) return "";
    var s = (Date.now() - new Date(d).getTime()) / 1000;
    if (s < 60) return "hace un momento";
    if (s < 3600) return "hace " + Math.floor(s / 60) + " min";
    if (s < 86400) return "hace " + Math.floor(s / 3600) + " h";
    var dias = Math.floor(s / 86400);
    return dias === 1 ? "hace 1 día" : "hace " + dias + " días";
  }
  function inicioDia(d) { var x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
  function sumarDias(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function lunes(d) { var x = inicioDia(d); return sumarDias(x, -((x.getDay() + 6) % 7)); }
  function inicioMes(d) { var x = new Date(d); return new Date(x.getFullYear(), x.getMonth(), 1); }
  function isoLocal(d) { if (!d) return ""; var x = new Date(d); return x.getFullYear() + "-" + ("0" + (x.getMonth() + 1)).slice(-2) + "-" + ("0" + x.getDate()).slice(-2); }
  function mismoDia(a, b) { return a && b && inicioDia(a).getTime() === inicioDia(b).getTime(); }
  function mesCorto(d) { return d.toLocaleDateString("es-PE", { month: "short" }).replace(".", ""); }

  var PRESETS = [["hoy", "Hoy"], ["ayer", "Ayer"], ["7d", "Últimos 7 días"], ["30d", "Últimos 30 días"],
                 ["mes", "Este mes"], ["mes_ant", "Mes pasado"], ["anio", "Este año"], ["todo", "Todo"]];
  /* [desde, hasta) del rango; null = sin límite */
  function limites(r) {
    var hoy = inicioDia(new Date()), man = sumarDias(hoy, 1);
    switch (r.clave) {
      case "hoy": return [hoy, man];
      case "ayer": return [sumarDias(hoy, -1), hoy];
      case "7d": return [sumarDias(hoy, -6), man];
      case "30d": return [sumarDias(hoy, -29), man];
      case "mes": return [inicioMes(hoy), man];
      case "mes_ant": return [new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1), inicioMes(hoy)];
      case "anio": return [new Date(hoy.getFullYear(), 0, 1), man];
      case "propio": return [r.desde ? inicioDia(r.desde) : null, r.hasta ? sumarDias(inicioDia(r.hasta), 1) : null];
      default: return [null, null];
    }
  }
  function enLimites(f, l) { if (!f) return false; var t = new Date(f); return (!l[0] || t >= l[0]) && (!l[1] || t < l[1]); }
  function enRango(f, r) { return enLimites(f, limites(r)); }
  function nombreRango(r) {
    if (r.clave === "propio") return mismoDia(r.desde, r.hasta) ? fecha(r.desde) : fecha(r.desde) + " – " + fecha(r.hasta);
    for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i][0] === r.clave) return PRESETS[i][1];
    return "Todo";
  }
  function primeraFecha() {
    var f = datos.ops.map(function (o) { return o.creado_en; }).concat(datos.clientes.map(function (c) { return c.perfil.creado_en; })).filter(Boolean).sort()[0];
    return f ? new Date(f) : new Date();
  }
  function limitesEfectivos(r) {
    var l = limites(r);
    return [l[0] || inicioDia(primeraFecha()), l[1] || sumarDias(inicioDia(new Date()), 1)];
  }
  function sufijoRango(r) {
    var l = limitesEfectivos(r);
    return r.clave === "todo" ? "todo" : isoLocal(l[0]) + "_a_" + isoLocal(sumarDias(l[1], -1));
  }

  /* ======================= red ======================= */
  function cab(extra, sinSesion) {
    var h = { apikey: KEY, "Content-Type": "application/json" };
    if (!sinSesion) h.Authorization = "Bearer " + (sesion ? sesion.access_token : KEY);
    for (var k in extra) h[k] = extra[k];
    return h;
  }
  /* si la sesión venció (dura 1 hora) se renueva sola y se repite el pedido */
  async function api(ruta, o, reintento) {
    o = o || {};
    var extra = {};
    if (o.prefer) extra.Prefer = o.prefer;
    var res = await fetch(base + ruta, { method: o.method || "GET", headers: cab(extra, o.sinSesion), body: o.body });
    var txt = await res.text();
    var d = null;
    try { d = txt ? JSON.parse(txt) : null; } catch (e) { d = txt; }
    if (!res.ok) {
      var m = (d && (d.msg || d.message || d.error_description || d.error)) || ("Error " + res.status);
      if (res.status === 401 && !reintento && !o.sinSesion && sesion && sesion.refresh_token && /jwt|expired|token/i.test(m)) {
        await renovar();
        return api(ruta, o, true);
      }
      var err = new Error(m); err.status = res.status; err.code = d && d.code; throw err;
    }
    return d;
  }
  function faltaFuncion(e) { return e && (e.status === 404 || e.code === "PGRST202"); }
  async function traerTodo(tabla) {
    var todo = [], desde = 0, LOTE = 1000;
    for (;;) {
      var lote = await api("/rest/v1/" + tabla + "?select=*&order=creado_en.desc,id.desc&limit=" + LOTE + "&offset=" + desde);
      todo = todo.concat(lote || []);
      if (!lote || lote.length < LOTE) break;
      desde += LOTE;
    }
    return todo;
  }
  /* escribe y COMPRUEBA que el servidor aplicó el cambio */
  async function escribir(ruta, metodo, cuerpo) {
    if (!esAdmin()) throw new Error("Tu usuario es de consulta: no puede hacer cambios.");
    var r = await api(ruta, { method: metodo, body: JSON.stringify(cuerpo), prefer: "return=representation" });
    if (!Array.isArray(r) || !r.length) throw new Error("El servidor no aplicó el cambio (sin permiso o el registro ya no existe).");
    return r;
  }

  /* ======================= sesión, rol y perfil ======================= */
  function guardar(s) {
    sesion = s;
    try { localStorage.setItem(SES, JSON.stringify({ refresh_token: s.refresh_token })); } catch (e) {}
  }
  async function renovar() {
    guardar(await api("/auth/v1/token?grant_type=refresh_token", { method: "POST", sinSesion: true, body: JSON.stringify({ refresh_token: sesion.refresh_token }) }));
  }
  function salir() {
    despedirse();
    sesion = null; rol = null;
    try { localStorage.removeItem(SES); } catch (e) {}
    location.reload();
  }
  async function obtenerRol() {
    try {
      var r = await api("/rest/v1/rpc/mi_rol", { method: "POST", body: "{}" });
      return r === "admin" || PERMISOS[r] ? r : null;
    } catch (e) {
      if (!e.status) throw e;
      if (!faltaFuncion(e)) return null;
    }
    try {
      var a = await api("/rest/v1/rpc/es_admin", { method: "POST", body: "{}" });
      return a === true ? "admin" : null;
    } catch (e) { if (!e.status) throw e; return null; }
  }
  async function cargarPerfil() {
    var correo = (sesion && sesion.user && sesion.user.email) || "";
    perfil = { nombre: correo.split("@")[0], puesto: esAdmin() ? "Administrador" : "Equipo", avatar: null, disponible: false, email: correo };
    try {
      var p = await api("/rest/v1/rpc/mi_perfil", { method: "POST", body: "{}" });
      if (p) {
        perfil.nombre = p.nombre || perfil.nombre;
        perfil.puesto = p.puesto || perfil.puesto;
        perfil.avatar = p.avatar || null;
        perfil.disponible = true;
      }
    } catch (e) { /* aún no se ejecutó el SQL: se usan los datos del correo */ }
    pintarYo();
  }
  function iniciales(n) {
    return String(n || "?").trim().split(/\s+/).slice(0, 2).map(function (w) { return w.charAt(0); }).join("").toUpperCase() || "?";
  }
  function avatarHTML(nombre, avatar, clase) {
    var ok = typeof avatar === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(avatar);
    return '<span class="ad-avatar' + (clase ? " " + clase : "") + '" aria-hidden="true">' + (ok ? '<img src="' + avatar + '" alt="">' : esc(iniciales(nombre))) + "</span>";
  }
  function pintarYo() {
    $("adAvatar").outerHTML = avatarHTML(perfil.nombre, perfil.avatar).replace('class="ad-avatar"', 'class="ad-avatar" id="adAvatar"');
    $("adYoNombre").textContent = perfil.nombre || "Mi cuenta";
    $("adYoPuesto").textContent = perfil.puesto || "";
    $("adUsuario").textContent = perfil.email || "";
  }

  /* ======================= carga de datos ======================= */
  async function cargar() {
    var t;
    if (esConsulta()) {
      var d = await api("/rest/v1/rpc/consulta_datos", { method: "POST", body: "{}" }) || {};
      t = [d.perfiles, d.documentos, d.tarjetas, d.cuentas, d.operaciones];
    } else {
      t = await Promise.all(["perfiles", "documentos", "tarjetas", "cuentas", "operaciones"].map(traerTodo));
    }
    var perfiles = t[0] || [], docs = t[1] || [], tarj = t[2] || [], ctas = t[3] || [], lista = t[4] || [];
    docs = docs.filter(function (d) { return !d.archivada; });   // fotos que el cliente retiró para volver a subirlas
    var notas = [];
    try { notas = await traerTodo("notas_cliente"); hay.notas = true; } catch (e) { hay.notas = false; }
    datos.atencion = {}; hay.atencion = false;
    try { (await api("/rest/v1/atencion?select=*") || []).forEach(function (a) { datos.atencion[a.cliente_id] = a; }); hay.atencion = true; } catch (e) { hay.atencion = false; }
    datos.reclamos = []; hay.reclamos = false;
    if (puede("ver_reclamos")) {
      try { datos.reclamos = await api("/rest/v1/rpc/reclamos_listar", { method: "POST", body: "{}" }) || []; hay.reclamos = true; } catch (e) { hay.reclamos = false; }
    }
    datos.historial = []; hay.historial = false;
    if (puede("auditoria")) {
      try { datos.historial = await api("/rest/v1/auditoria?select=*&order=creado_en.desc&limit=3000") || []; hay.historial = true; }
      catch (e) { hay.historial = false; }
    }
    var porId = {};
    perfiles.forEach(function (p) { porId[p.id] = { id: p.id, perfil: p, docs: [], tarjetas: [], cuentas: [], ops: [], notas: [] }; });
    function meter(l, campo, llave) { l.forEach(function (x) { var id = x[llave || "user_id"]; if (id && porId[id]) porId[id][campo].push(x); }); }
    meter(docs, "docs"); meter(tarj, "tarjetas"); meter(ctas, "cuentas"); meter(lista, "ops"); meter(notas, "notas", "cliente_id");
    datos.clientes = Object.keys(porId).map(function (k) {
      var c = porId[k], f = [c.perfil.creado_en];
      c.docs.concat(c.tarjetas, c.ops).forEach(function (x) { f.push(x.creado_en); if (x.completada_en) f.push(x.completada_en); });
      c.ultima = f.filter(Boolean).sort().pop();
      return c;
    });
    datos.porId = porId; datos.ops = lista; datos.docs = docs; datos.tarjetas = tarj;
    /* programa de beneficios: quién recomendó a quién y en qué nivel está cada cliente */
    var porCodigo = {};
    datos.clientes.forEach(function (c) { c.referidos = []; c.recomendadoPor = null; if (c.perfil.codigo_referido) porCodigo[c.perfil.codigo_referido] = c; });
    datos.clientes.forEach(function (c) { var r = c.perfil.referido_por && porCodigo[c.perfil.referido_por]; if (r && r !== c) { r.referidos.push(c); c.recomendadoPor = r; } });
    datos.clientes.forEach(function (c) { c.nivel = nivelDe(c); });
    var p = [];
    docs.forEach(function (d) { if (d.estado === "en_revision") p.push({ clase: "identidad", tabla: "documentos", fila: d, cliente: porId[d.user_id] }); });
    tarj.forEach(function (x) { if (x.estado === "en_revision" && !x.archivada) p.push({ clase: "tarjeta", tabla: "tarjetas", fila: x, cliente: porId[x.user_id] }); });
    p.sort(function (a, b) { return new Date(a.fila.creado_en) - new Date(b.fila.creado_en); });
    datos.pendientes = p;
  }
  async function cargarEquipo() {
    try { eq.lista = await api("/rest/v1/rpc/equipo_listar", { method: "POST", body: "{}" }) || []; eq.error = null; }
    catch (e) { eq.lista = []; eq.error = faltaFuncion(e) ? "falta_sql" : e.message; }
    eq.conEstado = eq.lista.some(function (t) { return "estado" in t; });
  }

  /* ======================= estado de conexión ======================= */
  /* Cada minuto el panel le dice al servidor si la persona está ACTIVA
     o AUSENTE (más de 5 min sin tocar nada, o en otra pestaña), y al
     cerrar, que se DESCONECTÓ. La respuesta trae el rol actual: si el
     administrador le cambió el acceso o se lo quitó, el panel se
     actualiza solo. */
  var pres = { enviado: null, enviadoEn: 0, latido: null, espera: null, ultimaAccion: Date.now(), apagado: false };
  var INACTIVO_MS = 5 * 60 * 1000;
  function estadoLocal() {
    if (document.visibilityState === "hidden") return "ausente";
    return Date.now() - pres.ultimaAccion > INACTIVO_MS ? "ausente" : "activo";
  }
  async function enviarPresencia(e) {
    if (!sesion || !rol || pres.apagado) return;
    pres.enviado = e; pres.enviadoEn = Date.now();
    var r;
    try { r = await api("/rest/v1/rpc/registrar_presencia", { method: "POST", body: JSON.stringify({ p_estado: e }) }); }
    catch (err) { if (faltaFuncion(err)) detenerPresencia(); return; }   // aún no se ejecutó el SQL
    if (sesion && rol && r !== rol) cambioDeRol(r);
  }
  function revisarPresencia(inmediato) {
    clearTimeout(pres.espera);
    pres.espera = setTimeout(function () {
      var e = estadoLocal();
      if (e !== pres.enviado || Date.now() - pres.enviadoEn > 50000) enviarPresencia(e);
    }, inmediato ? 0 : 1200);
  }
  function alActuar() {
    pres.ultimaAccion = Date.now();
    if (pres.enviado === "ausente" && document.visibilityState === "visible") revisarPresencia();
  }
  function alCambiarPestana() {
    if (document.visibilityState === "visible") pres.ultimaAccion = Date.now();
    revisarPresencia();
  }
  function despedirse() {
    if (!sesion || pres.apagado || !pres.enviado) return;
    try {
      fetch(base + "/rest/v1/rpc/registrar_presencia", { method: "POST", keepalive: true, headers: cab({}), body: JSON.stringify({ p_estado: "desconectado" }) }).catch(function () {});
    } catch (e) {}
  }
  function iniciarPresencia() {
    if (pres.latido) return;
    pres.apagado = false; pres.enviado = null; pres.ultimaAccion = Date.now();
    revisarPresencia(true);
    pres.latido = setInterval(function () { revisarPresencia(true); }, 60000);
    if (pres.oyentes) return;
    pres.oyentes = true;
    ["pointerdown", "keydown", "wheel", "touchstart", "mousemove"].forEach(function (ev) { document.addEventListener(ev, alActuar, { passive: true }); });
    document.addEventListener("visibilitychange", alCambiarPestana);
    window.addEventListener("pagehide", despedirse);
    window.addEventListener("pageshow", function (ev) { if (ev.persisted && !pres.apagado) { pres.ultimaAccion = Date.now(); revisarPresencia(true); } });
  }
  function detenerPresencia() {
    pres.apagado = true;
    clearInterval(pres.latido); clearTimeout(pres.espera); pres.latido = null;
  }
  /* el administrador cambió el acceso de esta persona (o se lo quitó) */
  function cambioDeRol(nuevo) {
    if (nuevo !== "admin" && nuevo !== "consulta" && nuevo !== "soporte") return accesoRetirado();
    rol = nuevo; cacheFotos = {};
    prepararSegunRol();
    if ((!esAdmin() && vista === "equipo") || (!puede("auditoria") && vista === "auditoria") || (!puede("ver_reclamos") && vista === "reclamos")) vista = "inicio";
    cargarPerfil();
    cargar().then(render).catch(function () {});
    IC.toast("Tu acceso cambió a " + NOMBRE_ROL[nuevo] + ".", "ok");
  }
  function accesoRetirado() {
    detenerPresencia();
    sesion = null; rol = null; cacheFotos = {};
    datos = { pendientes: [], clientes: [], ops: [], docs: [], tarjetas: [], historial: [], porId: {} };
    try { localStorage.removeItem(SES); } catch (e) {}
    cerrarDrawer(); cerrarMenu(); IC.closeModal();
    $("adView").innerHTML = "";
    $("adPanel").classList.add("hidden");
    $("adLogin").classList.remove("hidden");
    $("adLoginError").textContent = "Tu acceso al panel fue retirado. Si crees que es un error, habla con el administrador.";
    $("adLoginError").classList.remove("hidden");
  }

  /* ======================= fotos de documentos (administrador y soporte) ======================= */
  /* enlaces firmados de corta duración (15 min): si alguien copia uno,
     deja de servir enseguida */
  var VIDA_FOTO = 900;
  async function urlFoto(ruta) {
    if (!ruta || !verFotos()) return null;
    var c = cacheFotos[ruta];
    if (c && c.vence > Date.now()) return c.url;
    try {
      var r = await api("/storage/v1/object/sign/" + BUCKET + "/" + encodeURI(ruta), { method: "POST", body: JSON.stringify({ expiresIn: VIDA_FOTO }) });
      cacheFotos[ruta] = { url: base + "/storage/v1" + r.signedURL, vence: Date.now() + (VIDA_FOTO - 60) * 1000 };
      return cacheFotos[ruta].url;
    } catch (e) { return null; }
  }
  async function pintarFotos(cont) {
    var nodos = cont.querySelectorAll("[data-foto]");
    for (var i = 0; i < nodos.length; i++) {
      var n = nodos[i], u = await urlFoto(n.getAttribute("data-foto"));
      if (!n.isConnected) return;
      if (!u) { n.innerHTML = '<span class="ad-sinfoto">Sin foto</span>'; continue; }
      n.innerHTML = '<img src="' + u + '" alt=""><a class="ad-zoom" href="' + u + '" target="_blank" rel="noopener" title="Ver en grande" aria-label="Ver en grande">' +
        '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 3h6v6M10 14L21 3M21 14v7H3V3h7"/></svg></a>';
      (function (caja, enlace) {
        caja.querySelector("img").addEventListener("error", function () {
          caja.innerHTML = '<span class="ad-sinfoto">La imagen no se pudo abrir.<br><a href="' + enlace + '" target="_blank" rel="noopener">Descargar archivo</a></span>';
        });
      })(n, u);
    }
  }

  /* ======================= acciones (solo administrador) ======================= */
  async function accion(fn, btn, permiso) {
    if (ocupado) return;
    if (!(esAdmin() || (permiso && puede(permiso)))) { IC.toast("Tu puesto no permite hacer este cambio.", "err"); return; }
    ocupado = true;
    if (btn) btn.disabled = true;
    try { await fn(); }
    catch (e) { IC.toast("No se guardó: " + (e.message || "error de conexión"), "err"); }
    finally { ocupado = false; if (btn && btn.isConnected) btn.disabled = false; }
  }
  async function avisar(userId, titulo, texto, tipo) {
    try { await escribir("/rest/v1/avisos", "POST", { user_id: userId, titulo: titulo, texto: texto, tipo: tipo }); } catch (e) {}
  }
  async function decidir(item, aprobar, motivo) {
    if (!esAdmin()) {
      await api("/rest/v1/rpc/verificar_decidir", { method: "POST", body: JSON.stringify({ p_tabla: item.tabla, p_id: item.fila.id, p_aprobar: aprobar, p_motivo: motivo || null }) })
        .catch(function (e) { if (faltaFuncion(e)) throw new Error("Falta activar el acceso Verificador en Supabase (supabase-equipo-verificador.sql)."); throw e; });
      IC.toast(aprobar ? "Aprobado. El cliente ya fue avisado." : "Rechazado. El cliente ya fue avisado.", aprobar ? "ok" : "err");
      await cargar(); render();
      return;
    }
    var esIdent = item.clase === "identidad";
    var cuerpo = { estado: aprobar ? (esIdent ? "verificado" : "verificada") : "rechazado", revisado_en: new Date().toISOString() };
    if (!aprobar) cuerpo.motivo = motivo || null;
    await escribir("/rest/v1/" + item.tabla + "?id=eq." + item.fila.id, "PATCH", cuerpo);
    var titulo, texto;
    if (esIdent) {
      titulo = aprobar ? "Identidad verificada" : "Identidad rechazada";
      texto = aprobar ? "Ya validamos tu DNI y tu selfie. Puedes registrar tu tarjeta y crear tu operación."
                      : ("No pudimos validar tus documentos. " + (motivo || "Vuelve a subirlos con mejor luz y sin reflejos."));
      if (aprobar) texto = "Ya validamos tu DNI y tu selfie con DNI. Puedes registrar tu tarjeta y crear tu operación.";
    } else {
      titulo = aprobar ? "Tarjeta verificada" : "Tarjeta rechazada";
      texto = aprobar ? ("Tu tarjeta " + (item.fila.banco || "") + " terminada en " + (item.fila.ultimos4 || "") + " quedó habilitada.")
                      : ("No pudimos validar tu tarjeta. " + (motivo || "Revisa que la foto muestre tu nombre y los últimos 4 dígitos."));
    }
    await avisar(item.fila.user_id, titulo, texto, aprobar ? "ok" : "alerta");
    IC.toast(aprobar ? "Aprobado. El cliente ya fue avisado." : "Rechazado. El cliente ya fue avisado.", aprobar ? "ok" : "err");
    await cargar(); render();
  }
  var MOTIVOS = {
    identidad: ["La foto del DNI sale borrosa o con reflejos: vuelve a subirla con buena luz.",
                "Falta la selfie sosteniendo tu DNI, con tu cara y el DNI completos.",
                "Los datos del DNI no coinciden con los de tu registro.",
                "Tu DNI está vencido: sube uno vigente."],
    tarjeta: ["La foto no muestra tu nombre o los últimos 4 dígitos de la tarjeta.",
              "El nombre de la tarjeta no coincide con el de tu cuenta.",
              "Se ven los números completos de la tarjeta: tápalos y vuelve a subirla.",
              "El estado de cuenta no corresponde a la tarjeta registrada."]
  };
  function pedirMotivo(item) {
    IC.modal({
      title: "¿Por qué lo rechazas?",
      html: '<p class="muted">El cliente verá este mensaje en su panel, así sabrá qué corregir.</p>' +
        '<div class="ad-motivos">' + MOTIVOS[item.clase === "identidad" ? "identidad" : "tarjeta"].map(function (m, i) { return '<button type="button" class="ad-motivo" data-m="' + i + '">' + esc(m) + "</button>"; }).join("") + "</div>" +
        '<div class="field mt-8"><label for="adMotivo">Motivo</label><textarea id="adMotivo" rows="3" maxlength="300" placeholder="Elige uno de arriba o escribe el tuyo."></textarea></div>' +
        '<p class="form-error hidden" id="adMotivoErr">Escribe el motivo: el cliente lo necesita para corregir.</p>',
      actions: [{ label: "Cancelar", cls: "btn-outline-dark" },
        { label: "Rechazar y avisar", cls: "btn-danger", keepOpen: true, onClick: function () {
            var m = (($("adMotivo") && $("adMotivo").value) || "").trim();
            if (m.length < 5) { $("adMotivoErr").classList.remove("hidden"); $("adMotivo").focus(); return; }
            IC.closeModal();
            accion(function () { return decidir(item, false, m); }, null, "revisar");
          } }]
    });
    var lista = MOTIVOS[item.clase === "identidad" ? "identidad" : "tarjeta"];
    document.querySelectorAll("#modalBg .ad-motivo").forEach(function (b) {
      b.addEventListener("click", function () { $("adMotivo").value = lista[+b.dataset.m]; $("adMotivoErr").classList.add("hidden"); });
    });
  }
  var MSJ_PASO = {
    pago_recibido: ["Pago confirmado. El cliente ya fue avisado y la operación pasó a «Depositar».", "ok"],
    depositado: ["Depósito registrado. El cliente ya fue avisado y tiene su comprobante.", "ok"],
    cancelar: ["Operación cancelada. El cliente ya fue avisado.", "err"]
  };
  async function avanzarOperacion(op, paso, dato) {
    try {
      await api("/rest/v1/rpc/operacion_avanzar", { method: "POST", body: JSON.stringify({ p_id: op.id, p_paso: paso, p_dato: dato || null }) });
    } catch (e) {
      if (!faltaFuncion(e)) throw e;
      await avanzarSinSQL(op, paso, dato);   // el servidor todavía no tiene supabase-flujo-operaciones.sql
    }
    IC.toast(MSJ_PASO[paso][0], MSJ_PASO[paso][1]);
    cerrarDrawer();
    await cargar(); render();
  }
  async function avanzarSinSQL(op, paso, dato) {
    if (!esAdmin()) {
      if (paso === "pago_recibido") throw new Error("Falta activar el flujo nuevo en Supabase (supabase-flujo-operaciones.sql). Avisa al administrador.");
      await api("/rest/v1/rpc/operacion_cambiar", { method: "POST", body: JSON.stringify({ p_id: op.id, p_estado: paso === "depositado" ? "completada" : "cancelada" }) })
        .catch(function (e) { if (faltaFuncion(e)) throw new Error("Falta activar los puestos en Supabase (supabase-equipo-roles.sql)."); throw e; });
      return;
    }
    await escribir("/rest/v1/operaciones?id=eq." + op.id, "PATCH", { estado: { pago_recibido: "activa", depositado: "completada", cancelar: "cancelada" }[paso] });
    if (!op.user_id) return;
    if (paso === "pago_recibido") await avisar(op.user_id, "Recibimos tu pago", "Confirmamos el pago de " + dinero(op.monto) + " de tu operación " + (op.codigo || "") + ". Ahora depositamos " + dinero(op.neto) + " en tu cuenta " + (op.banco_cuenta || "") + ".", "info");
    else if (paso === "depositado") await avisar(op.user_id, "¡Depósito realizado!", "Ya depositamos " + dinero(op.neto) + " en tu cuenta " + (op.banco_cuenta || "") + (dato ? " (N° de operación " + dato + ")" : "") + ". Tu comprobante de la operación " + (op.codigo || "") + " ya está disponible.", "ok");
    else await avisar(op.user_id, "Operación cancelada", "La operación " + (op.codigo || "") + " fue cancelada" + (dato ? ": " + dato : "") + ". Si tienes dudas, escríbenos por WhatsApp.", "alerta");
  }
  /* ventana de confirmación con lista de control (y un campo opcional) */
  function confirmarConLista(o) {
    var bg = IC.modal({
      title: o.titulo,
      html: '<div class="ad-confirma">' + o.intro + "</div>" +
        (o.lista && o.lista.length ? '<fieldset class="ad-control"><legend>Confirma antes de seguir</legend>' + o.lista.map(function (t, k) { return '<label><input type="checkbox" data-c="' + k + '"><span>' + t + "</span></label>"; }).join("") + "</fieldset>" : "") +
        (o.campo ? (o.campo.opciones ? '<div class="ad-motivos mt-8">' + o.campo.opciones.map(function (m, i) { return '<button type="button" class="ad-motivo" data-m="' + i + '">' + esc(m) + "</button>"; }).join("") + "</div>" : "") +
          '<div class="field mt-8"><label for="adCampo">' + esc(o.campo.label) + '</label><input id="adCampo" type="text" maxlength="' + (o.campo.max || 120) + '" placeholder="' + esc(o.campo.ejemplo || "") + '" autocomplete="off"></div>' +
          '<p class="form-error hidden" id="adCampoErr">' + esc(o.campo.error) + "</p>" : "") +
        (o.nota ? '<p class="small text-muted mt-8">' + o.nota + "</p>" : ""),
      actions: [{ label: o.volver || "Volver", cls: "btn-outline-dark" },
        { label: o.boton, cls: o.cls || "btn-primary", keepOpen: true, onClick: function () {
            var v = o.campo ? ((($("adCampo") || {}).value) || "").trim() : "";
            if (o.campo && v.length < (o.campo.min || 1)) { $("adCampoErr").classList.remove("hidden"); $("adCampo").focus(); return; }
            IC.closeModal(); o.alConfirmar(v);
          } }]
    });
    var btn = bg.querySelector("#modalActions .btn:last-child"), checks = bg.querySelectorAll(".ad-control input");
    function revisar() { var listo = Array.prototype.every.call(checks, function (x) { return x.checked; }); btn.disabled = !listo; btn.title = listo ? "" : "Marca primero cada punto"; }
    if (checks.length) { revisar(); checks.forEach(function (x) { x.addEventListener("change", revisar); }); }
    bg.querySelectorAll(".ad-motivo").forEach(function (b) { b.addEventListener("click", function () { $("adCampo").value = o.campo.opciones[+b.dataset.m]; $("adCampoErr").classList.add("hidden"); }); });
    return bg;
  }
  function confirmarPagoRecibido(op) {
    confirmarConLista({
      titulo: "¿Llegó el pago?",
      intro: "<p>Operación <b>" + esc(op.codigo || "") + "</b> de " + esc(op.nombre || "") + ".</p>",
      lista: ["Revisé en la cuenta de recaudo o en la pasarela que llegaron <b>" + dinero(op.monto) + "</b>.",
              "Se pagó con su tarjeta registrada: <b>" + esc((op.banco_tarjeta || "—") + " ···· " + (op.ultimos4 || "")) + "</b>."],
      nota: "El cliente recibe el aviso «Recibimos tu pago» y la operación pasa a <b>Depositar</b>.",
      boton: "Sí, llegó el pago", volver: "Todavía no",
      alConfirmar: function () { accion(function () { return avanzarOperacion(op, "pago_recibido"); }, null, "cobrar"); }
    });
  }
  function confirmarDeposito(op) {
    var cta = cuentaDe(op), coincide = mismoTitular(cta.titular, op.nombre);
    confirmarConLista({
      titulo: "Registrar el depósito",
      intro: '<div class="ad-dep-res"><span>Depositar</span><b>' + dinero(op.neto) + "</b><small>" + esc([cta.banco, cta.tipo, cta.numero].filter(Boolean).join(" · ") || "Cuenta no registrada") +
        (cta.titular ? "<br>Titular: " + esc(cta.titular) : "") + "</small></div>" +
        (coincide === false ? '<p class="ad-alerta-txt">El titular de la cuenta no coincide con el nombre del cliente. Confírmalo antes de depositar.</p>' : ""),
      lista: ["Transferí <b>" + dinero(op.neto) + "</b> (lo que recibe el cliente, no los " + dinero(op.monto) + " cobrados).",
              "La cuenta de destino es del propio cliente: <b>" + esc(op.nombre || "") + "</b>."],
      campo: { label: "N° de operación del depósito", ejemplo: "Ej. 00123456", min: 4, max: 60, error: "Escribe el número de operación que te dio el banco (mínimo 4 caracteres)." },
      nota: "El cliente recibe el aviso con este número y su comprobante queda disponible.",
      boton: "Marcar depositado",
      alConfirmar: function (ref) { accion(function () { return avanzarOperacion(op, "depositado", ref); }, null, "pagar"); }
    });
  }
  function confirmarCancelar(op) {
    var cobrado = porDepositar(op);
    confirmarConLista({
      titulo: "Cancelar operación",
      intro: "<p>Vas a cancelar la operación <b>" + esc(op.codigo || "") + "</b> de " + esc(op.nombre || "") + ".</p>" +
        (cobrado ? '<p class="ad-alerta-txt">El pago ya llegó: antes de cancelar, devuélvele al cliente ' + dinero(op.monto) + ".</p>" : ""),
      lista: cobrado ? ["Ya coordiné con el cliente la devolución de su dinero."] : [],
      campo: { label: "Motivo (lo verá el cliente)", min: 5, max: 300, error: "Escribe el motivo: queda registrado y el cliente lo verá.",
               opciones: cobrado ? ["El cliente pidió anularla y se le devolvió el pago.", "La cuenta de destino no está a nombre del cliente."]
                                 : ["El cliente no realizó el pago.", "El cliente desistió de la operación.", "El pago no se hizo con la tarjeta registrada.", "La cuenta de destino no está a nombre del cliente."] },
      boton: "Cancelar operación", cls: "btn-danger",
      alConfirmar: function (m) { accion(function () { return avanzarOperacion(op, "cancelar", m); }, null, cobrado || !puede("cobrar") ? "pagar" : "cobrar"); }
    });
  }
  async function guardarNota(c, texto, btn) {
    await accion(async function () {
      var r = await api("/rest/v1/notas_cliente", { method: "POST", body: JSON.stringify({ cliente_id: c.id, texto: texto }), prefer: "return=representation" });
      if (!Array.isArray(r) || !r.length) throw new Error("El servidor no guardó la nota.");
      c.notas.unshift(r[0]);
      IC.toast("Nota guardada.", "ok");
      render();
    }, btn, "notas");
  }
  /* ---------- WhatsApp con respuestas rápidas ---------- */
  function plantillasWA(p, op) {
    var n = String((p && p.nombres) || "").split(" ")[0], yo = String(perfil.nombre || "").split(" ")[0];
    var l = [
      ["Saludo", "Hola " + n + ", te escribe " + yo + " de Impulsa Crédito. ¿En qué te puedo ayudar?"],
      ["Falta su DNI", "Hola " + n + ", para continuar necesitamos tu DNI (frente y reverso) y una selfie sosteniendo tu DNI. Súbelos en impulsacredito.com/app → Identificación."],
      ["Foto no se lee", "Hola " + n + ", revisamos tus fotos pero no se leen bien. ¿Puedes volver a subirlas con buena luz y sin reflejos en impulsacredito.com/app?"],
      ["Identidad aprobada", "Hola " + n + ", ya verificamos tu identidad ✅. El siguiente paso es registrar tu tarjeta y tu cuenta en impulsacredito.com/app."],
      ["Falta su tarjeta", "Hola " + n + ", tu identidad ya está verificada ✅. Ahora registra la tarjeta de crédito que quieres efectivizar en impulsacredito.com/app → Mis tarjetas."],
      ["Tarjeta aprobada", "Hola " + n + ", tu tarjeta quedó verificada ✅. Ya puedes crear tu operación en impulsacredito.com/app → Nueva operación."],
      ["Falta su cuenta", "Hola " + n + ", solo falta agregar la cuenta bancaria a tu nombre donde recibirás el dinero: impulsacredito.com/app → Mis cuentas."],
      ["Crea tu operación", "Hola " + n + ", ya tienes todo listo ✅. Crea tu operación en impulsacredito.com/app → Nueva operación y te depositamos el mismo día hábil."]
    ];
    if (op) {
      l.push(["Datos de pago", "Hola " + n + ", recibimos tu operación " + (op.codigo || "") + " por " + dinero(op.monto) + ". Para el cobro con tu tarjeta " + (op.banco_tarjeta || "") + " ····" + (op.ultimos4 || "") + " usa este link o estos datos: [pega aquí el link o los datos de pago]. Apenas se confirme, te depositamos " + dinero(op.neto) + " el mismo día hábil."]);
      l.push(["Pago recibido", "Hola " + n + ", confirmamos tu pago de " + dinero(op.monto) + " ✅. Ya estamos depositando " + dinero(op.neto) + " en tu cuenta " + (op.banco_cuenta || "") + "."]);
    } else {
      l.push(["Operación recibida", "Hola " + n + ", recibimos tu solicitud de operación. En breve te enviamos por aquí los datos para realizar el pago."]);
    }
    if (puede("pagar")) l.push(["Depósito realizado", "Hola " + n + ", ya realizamos el depósito" + (op ? " de " + dinero(op.neto) + (op.deposito_ref ? " (N° de operación " + op.deposito_ref + ")" : "") : "") + " en tu cuenta. Puedes ver tu comprobante en impulsacredito.com/app → Comprobantes."]);
    return l;
  }
  function waCliente(p, c, plantilla, op) {
    if (!verContacto()) return;
    var tel = String((p && p.celular) || "").replace(/\D/g, "");
    if (!tel) { IC.toast("Este cliente no dejó su celular.", "err"); return; }
    if (tel.length === 9) tel = "51" + tel;
    var l = plantillasWA(p, op), ini = 0;
    l.forEach(function (x, i) { if (x[0] === plantilla) ini = i; });
    IC.modal({
      title: "Escribir a " + (((p && p.nombres) || "") + " " + ((p && p.apellidos) || "")).trim(),
      html: '<p class="muted">Elige un mensaje, ajústalo si quieres y ábrelo en WhatsApp.</p>' +
        '<div class="ad-plantillas">' + l.map(function (x, i) { return '<button type="button" class="ad-motivo' + (i === ini ? " on" : "") + '" data-p="' + i + '">' + esc(x[0]) + "</button>"; }).join("") + "</div>" +
        '<div class="field mt-8"><label for="adWaTexto">Mensaje</label><textarea id="adWaTexto" rows="5" maxlength="1000">' + esc(l[ini][1]) + "</textarea></div>" +
        '<p class="small text-muted">Se abre WhatsApp con el número ' + esc(tel.replace(/^51/, "")) + ".</p>",
      actions: [{ label: "Cancelar", cls: "btn-outline-dark" },
        { label: "Abrir WhatsApp", cls: "btn-primary", onClick: function () {
            var t = (($("adWaTexto") && $("adWaTexto").value) || "").trim();
            window.open("https://wa.me/" + tel + "?text=" + encodeURIComponent(t), "_blank", "noopener");
            if (c && hay.atencion && !atiende(c.id)) tomarCliente(c, true);
          } }]
    });
    document.querySelectorAll("#modalBg [data-p]").forEach(function (b) {
      b.addEventListener("click", function () {
        document.querySelectorAll("#modalBg [data-p]").forEach(function (x) { x.classList.toggle("on", x === b); });
        $("adWaTexto").value = l[+b.dataset.p][1];
      });
    });
  }

  /* ---------- "Lo atiendo yo" ---------- */
  function miId() { return (sesion && sesion.user && sesion.user.id) || ""; }
  function atiende(clienteId) {
    var a = datos.atencion[clienteId];
    if (!a) return null;
    if (a.por !== miId() && new Date(a.desde) < new Date(Date.now() - 2 * 3600 * 1000)) return null; // más de 2 horas: queda libre
    return a;
  }
  function esMio(a) { return !!a && a.por === miId(); }
  async function tomarCliente(c, callado) {
    try {
      var r = await api("/rest/v1/rpc/atencion_tomar", { method: "POST", body: JSON.stringify({ p_cliente: c.id }) });
      if (r) datos.atencion[c.id] = r;
      if (!callado) IC.toast("Listo: el equipo verá que tú atiendes a este cliente.", "ok");
      render();
    } catch (e) { IC.toast(e.message || "No se pudo marcar.", "err"); }
  }
  async function soltarCliente(c) {
    try { await api("/rest/v1/rpc/atencion_soltar", { method: "POST", body: JSON.stringify({ p_cliente: c.id }) }); delete datos.atencion[c.id]; render(); }
    catch (e) { IC.toast(e.message || "No se pudo soltar.", "err"); }
  }
  function atencionHTML(c, conBoton) {
    if (!hay.atencion || !c) return "";
    var a = atiende(c.id);
    if (a) return '<span class="ad-atiende' + (esMio(a) ? " mio" : "") + '">' + (esMio(a) ? "Lo atiendes tú" : "Lo atiende " + esc(a.por_nombre || "otra persona")) + " · " + esc(hace(a.desde)) + "</span>" +
      (conBoton && (esMio(a) || esAdmin()) ? '<button type="button" class="ad-boton-sec ad-btn-mini" data-soltar="' + esc(c.id) + '">Soltar</button>' : "");
    return conBoton ? '<button type="button" class="ad-boton-sec ad-btn-mini" data-tomar="' + esc(c.id) + '">Lo atiendo yo</button>' : "";
  }
  function enlazarAtencion(cont) {
    cont.querySelectorAll("[data-tomar]").forEach(function (b) { b.addEventListener("click", function (e) { e.stopPropagation(); var c = datos.porId[b.dataset.tomar]; if (c) tomarCliente(c); }); });
    cont.querySelectorAll("[data-soltar]").forEach(function (b) { b.addEventListener("click", function (e) { e.stopPropagation(); var c = datos.porId[b.dataset.soltar]; if (c) soltarCliente(c); }); });
  }

  /* ======================= cuenta propia: contraseña y perfil ======================= */
  function validarClave(p) { return p.length >= 8 && /\d/.test(p) && /[a-zA-Z]/.test(p); }
  function cambiarClave() {
    IC.modal({
      title: "Cambiar mi contraseña",
      html: '<p class="muted">Mínimo 8 caracteres, con letras y al menos un número.</p>' +
        '<div class="field mt-8"><label for="adClave1">Contraseña nueva</label><input type="password" id="adClave1" autocomplete="new-password"></div>' +
        '<div class="field"><label for="adClave2">Repítela</label><input type="password" id="adClave2" autocomplete="new-password"></div><p class="form-error hidden" id="adClaveErr"></p>',
      actions: [{ label: "Cancelar", cls: "btn-outline-dark" },
        { label: "Guardar", cls: "btn-primary", keepOpen: true, onClick: async function (b) {
            var p1 = $("adClave1").value, p2 = $("adClave2").value, err = $("adClaveErr");
            function mal(t) { err.textContent = t; err.classList.remove("hidden"); }
            if (!validarClave(p1)) return mal("Mínimo 8 caracteres, con letras y al menos un número.");
            if (p1 !== p2) return mal("Las contraseñas no coinciden.");
            b.disabled = true; b.textContent = "Guardando...";
            try { await api("/auth/v1/user", { method: "PUT", body: JSON.stringify({ password: p1 }) }); IC.closeModal(); IC.toast("Contraseña actualizada.", "ok"); }
            catch (e) { b.disabled = false; b.textContent = "Guardar"; mal(/different/i.test(e.message) ? "Debe ser distinta a la actual." : (e.message || "No se pudo cambiar.")); }
          } }]
    });
  }
  /* recorta la foto al centro y la guarda pequeña (200 px), como un avatar */
  function fotoCuadrada(archivo) {
    return new Promise(function (ok, mal) {
      if (!archivo || !/^image\//.test(archivo.type)) return mal(new Error("Elige una imagen (JPG o PNG)."));
      if (archivo.size > 12 * 1024 * 1024) return mal(new Error("La imagen pesa demasiado (máximo 12 MB)."));
      var fr = new FileReader();
      fr.onload = function () {
        var img = new Image();
        img.onload = function () {
          var lado = Math.min(img.width, img.height), c = document.createElement("canvas");
          c.width = c.height = 200;
          c.getContext("2d").drawImage(img, (img.width - lado) / 2, (img.height - lado) / 2, lado, lado, 0, 0, 200, 200);
          ok(c.toDataURL("image/jpeg", 0.85));
        };
        img.onerror = function () { mal(new Error("No se pudo leer la imagen.")); };
        img.src = fr.result;
      };
      fr.onerror = function () { mal(new Error("No se pudo leer el archivo.")); };
      fr.readAsDataURL(archivo);
    });
  }
  /* elegir el tipo de acceso de un trabajador (Consulta o Soporte) */
  function elegirRolHTML(nombreCampo, actual) {
    function op(v, tit, txt) {
      return '<label class="ad-op-rol"><input type="radio" name="' + nombreCampo + '" value="' + v + '"' + (actual === v ? " checked" : "") + ">" +
        "<span><b>" + tit + "</b><small>" + txt + "</small></span></label>";
    }
    return '<div class="ad-campo-rol"><span class="ad-campo-tit" id="' + nombreCampo + 'Tit">Tipo de acceso</span>' +
      '<div class="ad-elegir-rol" role="radiogroup" aria-labelledby="' + nombreCampo + 'Tit">' +
        ["supervisor", "verificador", "tesoreria", "soporte", "cumplimiento", "consulta"].map(function (r) { return op(r, NOMBRE_ROL[r], DESC_ROL[r]); }).join("") +
      "</div><p class=\"ad-campo-nota\">Solo tú manejas al equipo y eliminas clientes. Lo que puede cada puesto está en la tabla de abajo.</p></div>";
  }
  function rolDe(t) { return t && PERMISOS[t.rol] ? t.rol : "consulta";
  }
  function rolElegido(nombreCampo) {
    var r = document.querySelector('input[name="' + nombreCampo + '"]:checked');
    return r ? r.value : "consulta";
  }
  /* formulario de perfil reutilizable (mi perfil y editar trabajador) */
  function modalPerfil(o) {
    var foto = o.avatar || null, cambio = null;   // cambio: null = sin tocar, "" = quitar, dataURL = nueva
    IC.modal({
      title: o.titulo,
      html: '<div class="ad-foto-perfil"><span id="pfAvatar">' + avatarHTML(o.nombre, foto, "grande") + "</span>" +
          '<div><label class="btn btn-outline-dark btn-sm">Cambiar foto<input type="file" id="pfArchivo" accept="image/*"></label> ' +
          '<button type="button" class="btn btn-ghost-dark btn-sm" id="pfQuitar">Quitar</button></div></div>' +
        '<div class="field"><label for="pfNombre">Nombre</label><input id="pfNombre" maxlength="80" value="' + esc(o.nombre || "") + '"></div>' +
        '<div class="field"><label for="pfPuesto">Puesto de trabajo</label><input id="pfPuesto" maxlength="60" value="' + esc(o.puesto || "") + '"' + (o.puestoBloqueado ? " disabled" : "") + ' placeholder="Ej. Asesora comercial"></div>' +
        (o.puestoBloqueado ? '<p class="muted" style="font-size:.78rem">El puesto lo asigna el administrador.</p>' : "") +
        (o.rol ? elegirRolHTML("pfRol", o.rol) : "") +
        '<p class="form-error hidden" id="pfErr"></p>',
      actions: [{ label: "Cancelar", cls: "btn-outline-dark" },
        { label: "Guardar", cls: "btn-primary", keepOpen: true, onClick: async function (b) {
            var nom = $("pfNombre").value.trim(), pue = $("pfPuesto").value.trim(), err = $("pfErr");
            if (nom.length < 2) { err.textContent = "Escribe el nombre."; err.classList.remove("hidden"); return; }
            b.disabled = true; b.textContent = "Guardando...";
            try { await o.guardar(nom, pue, cambio, o.rol ? rolElegido("pfRol") : null); IC.closeModal(); IC.toast(o.aviso ? o.aviso() : "Perfil guardado.", "ok"); }
            catch (e) { b.disabled = false; b.textContent = "Guardar"; err.textContent = faltaFuncion(e) ? "Primero ejecuta supabase-equipo-consulta.sql en Supabase." : (e.message || "No se pudo guardar."); err.classList.remove("hidden"); }
          } }]
    });
    $("pfArchivo").addEventListener("change", function () {
      fotoCuadrada(this.files[0]).then(function (url) { cambio = url; $("pfAvatar").innerHTML = avatarHTML($("pfNombre").value, url, "grande"); })
        .catch(function (e) { IC.toast(e.message, "err"); });
    });
    $("pfQuitar").addEventListener("click", function () { cambio = ""; $("pfAvatar").innerHTML = avatarHTML($("pfNombre").value, null, "grande"); });
  }
  function miPerfil() {
    if (!perfil.disponible) { IC.modal({ title: "Mi perfil", text: "Para guardar tu foto y tu puesto, primero ejecuta supabase-equipo-consulta.sql en Supabase." }); return; }
    modalPerfil({
      titulo: "Mi perfil", nombre: perfil.nombre, puesto: perfil.puesto, avatar: perfil.avatar, puestoBloqueado: esConsulta(),
      guardar: async function (nom, pue, foto) {
        await api("/rest/v1/rpc/mi_perfil_guardar", { method: "POST", body: JSON.stringify({ p_nombre: nom, p_puesto: esConsulta() ? null : pue, p_avatar: foto }) });
        perfil.nombre = nom; if (!esConsulta()) perfil.puesto = pue || "Administrador";
        if (foto !== null) perfil.avatar = foto || null;
        pintarYo(); if (vista === "equipo") render();
      }
    });
  }

  /* ======================= Excel (solo administrador) ======================= */
  function descargarCSV(nombreArchivo, filas) {
    if (!puede("exportar")) { IC.toast("Tu puesto no permite descargar datos.", "err"); return; }
    if (!filas.length) { IC.toast("No hay datos en ese periodo.", "err"); return; }
    var cols = Object.keys(filas[0]), sep = ";";
    function celda(v) {
      if (v === null || v === undefined) return "";
      var t = String(v);
      if (/^[=+\-@]/.test(t) && isNaN(Number(t))) t = "'" + t;   // evita fórmulas escondidas
      if (t.indexOf(sep) >= 0 || t.indexOf('"') >= 0 || /[\r\n]/.test(t)) t = '"' + t.replace(/"/g, '""') + '"';
      return t;
    }
    var csv = cols.join(sep) + "\r\n" + filas.map(function (f) { return cols.map(function (c) { return celda(f[c]); }).join(sep); }).join("\r\n");
    var url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" }));
    var a = document.createElement("a");
    a.href = url; a.download = "impulsa-" + nombreArchivo + ".csv";
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    IC.toast("Descargado. Ábrelo con Excel o Google Sheets.", "ok");
  }
  function filasClientes(lista) {
    return lista.map(function (c) {
      var idd = c.docs[0], comp = c.ops.filter(completada);
      return { "DNI": c.perfil.documento || "", "Cliente": nombre(c), "Celular": c.perfil.celular || "", "Correo": c.perfil.email || "",
        "DNI y selfie": idd ? idd.estado : "sin subir", "N tarjetas": c.tarjetas.length,
        "Tarjetas": c.tarjetas.map(function (t) { return (t.banco || "") + " " + (t.marca || "") + " ****" + (t.ultimos4 || ""); }).join(" | "),
        "N cuentas": c.cuentas.length, "Cuentas": c.cuentas.map(function (a) { return (a.banco || "") + " " + (a.numero || ""); }).join(" | "),
        "N operaciones": c.ops.length, "Efectivizado": sumar(comp, "monto"), "Comision": sumar(comp, "comision"),
        "Se registro": fechaHora(c.perfil.creado_en), "Ultima actividad": fechaHora(c.ultima) };
    });
  }
  function filasOperaciones(lista) {
    return lista.map(function (o) {
      return { "Codigo": o.codigo || "", "Fecha": fechaHora(o.creado_en), "Cliente": o.nombre || "", "DNI": o.documento || "", "Celular": o.celular || "",
        "Tarjeta": (o.banco_tarjeta || "") + " ****" + (o.ultimos4 || ""), "Banco destino": o.banco_cuenta || "", "Cuenta destino": o.numero_cuenta || "",
        "Monto": Number(o.monto || 0), "Comision": Number(o.comision || 0), "Recibe": Number(o.neto || 0), "Estado": o.estado || "",
        "Pago recibido": o.pago_recibido_en ? fechaHora(o.pago_recibido_en) : "", "Depositada": o.completada_en ? fechaHora(o.completada_en) : "",
        "N operacion deposito": o.deposito_ref || "", "Motivo de cancelacion": o.cancelada_motivo || "" };
    });
  }

  /* ======================= piezas de interfaz ======================= */
  function svg(d) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + "</svg>"; }
  var ICO = {
    wa: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M17.5 14.4c-.3-.2-1.7-.9-2-1-.3-.1-.5-.1-.7.1-.2.3-.7 1-.9 1.2-.2.2-.3.2-.6.1-1.7-.9-2.9-1.6-4-3.5-.3-.5.3-.5.8-1.5.1-.2 0-.4 0-.5s-.7-1.6-.9-2.2c-.2-.5-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4-.3.3-1 1-1 2.5s1.1 2.9 1.2 3.1c.1.2 2.1 3.2 5.1 4.5 1.9.8 2.6.9 3.5.7.6-.1 1.7-.7 1.9-1.3.2-.7.2-1.2.2-1.3-.1-.2-.3-.2-.5-.3z"/><path d="M12 2a10 10 0 00-8.6 15L2 22l5.2-1.4A10 10 0 1012 2zm0 18.2a8.2 8.2 0 01-4.2-1.1l-.3-.2-3.1.8.8-3-.2-.3A8.2 8.2 0 1112 20.2z"/></svg>',
    buscar: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>'),
    excel: svg('<path d="M12 3v12M7 12l5 5 5-5M5 21h14"/>'),
    cal: svg('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
    chev: '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
    soles: svg('<rect x="2" y="6" width="20" height="12" rx="3"/><circle cx="12" cy="12" r="2.5"/>'),
    estrella: svg('<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>'),
    check: svg('<path d="M20 6L9 17l-5-5"/>'),
    persona: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0116 0"/>'),
    doc: svg('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>'),
    deposito: svg('<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 21h16"/>'),
    libro: svg('<path d="M12 6.5C10.5 5 8.5 4.5 6 4.5c-1 0-2 .1-2.8.3v13c.8-.2 1.8-.3 2.8-.3 2.5 0 4.5.5 6 2 1.5-1.5 3.5-2 6-2 1 0 2 .1 2.8.3v-13c-.8-.2-1.8-.3-2.8-.3-2.5 0-4.5.5-6 2zM12 6.5v13"/>'),
    mano: svg('<path d="M8 13V5.5a1.5 1.5 0 013 0V12M11 11V4a1.5 1.5 0 013 0v7M14 11V5.5a1.5 1.5 0 013 0V14c0 4-2.5 7-6.5 7S5 18.5 4.5 16L3 12.5a1.5 1.5 0 012.6-1.5L8 14"/>')
  };
  function chip(estado) {
    var m = { en_revision: ["En revisión", "warn"], verificado: ["Verificado", "ok"], verificada: ["Verificada", "ok"], rechazado: ["Rechazado", "err"],
      completada: ["Depositada", "ok"], cancelada: ["Cancelada", "err"], pend_pago: ["Esperando pago", "warn"], activa: ["Pago recibido", "info"], sin_subir: ["Sin DNI", ""] };
    var v = m[estado] || [estado || "—", ""];
    return '<span class="ad-chip ' + v[1] + '">' + esc(v[0]) + "</span>";
  }
  function nombre(c) { if (!c || !c.perfil) return "Cliente sin perfil"; return ((c.perfil.nombres || "") + " " + (c.perfil.apellidos || "")).trim() || "Sin nombre"; }
  function completada(o) { return o.estado === "completada"; }
  function pendiente(o) { return o.estado === "pend_pago" || o.estado === "activa"; }
  function porCobrar(o) { return o.estado === "pend_pago"; }       // paso 2: confirmar que llegó el pago
  function porDepositar(o) { return o.estado === "activa"; }       // paso 3: depositar al cliente

  /* ---------- los 4 pasos del cliente (los mismos que ve en su panel) ---------- */
  function pasosCliente(c) {
    var idn = c.docs[0], ie = idn ? idn.estado : "sin_subir";
    var tarj = c.tarjetas.filter(function (t) { return !t.archivada; }), ctas = c.cuentas.filter(function (a) { return !a.archivada; });
    var tOk = tarj.filter(function (t) { return t.estado === "verificada"; }).length, tRev = tarj.some(function (t) { return t.estado === "en_revision"; });
    var hechas = c.ops.filter(completada).length;
    return [
      { n: "Identidad", e: ie === "verificado" ? "ok" : ie === "en_revision" ? "rev" : ie === "rechazado" ? "err" : "falta",
        t: ie === "verificado" ? "Verificada" : ie === "en_revision" ? "Por verificar" : ie === "rechazado" ? "Rechazada" : "No subió su DNI" },
      { n: "Tarjeta", e: tOk ? "ok" : tRev ? "rev" : tarj.length ? "err" : "falta",
        t: tOk ? plural(tOk, "verificada", "verificadas") : tRev ? "Por verificar" : tarj.length ? "Rechazada" : "No registró tarjeta" },
      { n: "Cuenta", e: ctas.length ? "ok" : "falta", t: ctas.length ? plural(ctas.length, "cuenta", "cuentas") : "No agregó cuenta" },
      { n: "Operación", e: hechas ? "ok" : c.ops.some(pendiente) ? "rev" : "falta",
        t: hechas ? plural(hechas, "depositada", "depositadas") : c.ops.some(porDepositar) ? "Por depositar" : c.ops.some(porCobrar) ? "Esperando pago" : "Sin operación" }
    ];
  }
  /* qué sigue con este cliente y a quién le toca: primero lo del equipo, después lo del cliente */
  function siguientePaso(c) {
    var idn = c.docs[0], ie = idn ? idn.estado : "sin_subir";
    var tarj = c.tarjetas.filter(function (t) { return !t.archivada; }), ctas = c.cuentas.filter(function (a) { return !a.archivada; });
    var tRev = tarj.filter(function (t) { return t.estado === "en_revision"; }), tOk = tarj.some(function (t) { return t.estado === "verificada"; });
    var dep = c.ops.filter(porDepositar)[0], cob = c.ops.filter(porCobrar)[0], ult = c.ultima;
    if (ie === "en_revision") return { turno: "equipo", texto: "Verificar su identidad", boton: "Verificar", accion: "verificar", desde: idn.creado_en };
    if (dep) return { turno: "equipo", texto: "Depositar " + dinero(dep.neto) + " · " + (dep.codigo || ""), boton: "Depositar", accion: "depositar", desde: dep.pago_recibido_en || dep.creado_en, op: dep };
    if (cob) return { turno: "equipo", texto: "Confirmar el pago de " + dinero(cob.monto) + " · " + (cob.codigo || ""), boton: "Confirmar pago", accion: "cobrar", desde: cob.creado_en, op: cob };
    if (ie === "verificado" && tRev.length) return { turno: "equipo", texto: "Verificar su tarjeta " + (tRev[0].banco || "") + " ····" + (tRev[0].ultimos4 || ""), boton: "Verificar", accion: "verificar", desde: tRev[0].creado_en };
    if (ie === "sin_subir") return { turno: "cliente", texto: "Subir su DNI y su selfie", plantilla: "Falta su DNI", desde: c.perfil.creado_en };
    if (ie === "rechazado") return { turno: "cliente", texto: "Volver a subir su DNI (fue rechazado)", plantilla: "Foto no se lee", desde: idn.revisado_en || idn.creado_en };
    if (!tarj.length) return { turno: "cliente", texto: "Registrar su tarjeta de crédito", plantilla: "Falta su tarjeta", desde: idn.revisado_en || ult };
    if (!tOk && !tRev.length) return { turno: "cliente", texto: "Corregir su tarjeta (fue rechazada)", plantilla: "Foto no se lee", desde: ult };
    if (!ctas.length) return { turno: "cliente", texto: "Agregar su cuenta bancaria", plantilla: "Falta su cuenta", desde: ult };
    if (!c.ops.some(completada)) return { turno: "cliente", texto: "Crear su primera operación", plantilla: "Crea tu operación", desde: ult };
    return { turno: "listo", texto: "Al día" };
  }
  function pasosMiniHTML(c) {
    return '<ol class="ad-pasos-mini" aria-label="Progreso">' + pasosCliente(c).map(function (p, i) {
      return '<li class="' + p.e + '" title="' + esc(p.n + ": " + p.t) + '"><span>' + (p.e === "ok" ? "✓" : i + 1) + "</span><small>" + esc(p.n) + "</small></li>";
    }).join("") + "</ol>";
  }
  function turnoHTML(t) { return '<span class="ad-turno-tag ' + t + '">' + { equipo: "Le toca al equipo", cliente: "Le toca al cliente", listo: "Al día" }[t] + "</span>"; }

  /* la cuenta de destino de una operación, con su titular */
  function cuentaDe(op) {
    var c = op.user_id && datos.porId[op.user_id];
    var a = c && op.cuenta_id ? c.cuentas.filter(function (x) { return x.id === op.cuenta_id; })[0] : null;
    return { banco: (a && a.banco) || op.banco_cuenta || "", numero: (a && a.numero) || op.numero_cuenta || "", cci: (a && a.cci) || "",
             tipo: (a && a.tipo) || "", moneda: (a && a.moneda) || "", titular: (a && a.titular) || "" };
  }
  function palabras(t) { return String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z ]/g, " ").split(/\s+/).filter(function (w) { return w.length > 2; }); }
  function mismoTitular(a, b) {
    var x = palabras(a), y = palabras(b);
    if (!x.length || !y.length) return null;
    return x.filter(function (w) { return y.indexOf(w) >= 0; }).length >= Math.min(2, x.length, y.length);
  }
  function cancelada(o) { return o.estado === "cancelada"; }
  function sumar(l, campo) { return l.reduce(function (a, o) { return a + Number(o[campo] || 0); }, 0); }
  function estadoIdentidad(c) { return c.docs[0] ? c.docs[0].estado : "sin_subir"; }
  function seg(id, opciones, actual) {
    return '<div class="ad-seg" role="group" id="' + id + '">' + opciones.map(function (o) {
      return '<button data-seg="' + o[0] + '" class="' + (o[0] === actual ? "on" : "") + '" aria-pressed="' + (o[0] === actual) + '"' + (o[2] ? ' title="' + esc(o[2]) + '"' : "") + ">" + o[1] + "</button>";
    }).join("") + "</div>";
  }
  function enlazarSeg(id, fn) { var g = $(id); if (g) g.querySelectorAll("[data-seg]").forEach(function (b) { b.addEventListener("click", function () { fn(b.dataset.seg); }); }); }
  function th(texto, campo, est, clase) {
    var c = clase ? ' class="' + clase + '"' : "";
    if (!campo) return "<th" + c + ">" + texto + "</th>";
    var on = est.orden === campo;
    return "<th" + c + ' aria-sort="' + (on ? (est.dir > 0 ? "ascending" : "descending") : "none") + '"><button class="ad-orden-btn' + (on ? " on" : "") + '" data-orden="' + campo + '">' + texto +
      '<span class="fl" aria-hidden="true">' + (on ? (est.dir > 0 ? "▲" : "▼") : "↕") + "</span></button></th>";
  }
  function enlazarOrden(cont, est) {
    cont.querySelectorAll("[data-orden]").forEach(function (b) {
      b.addEventListener("click", function () {
        var c = b.dataset.orden;
        if (est.orden === c) est.dir = -est.dir; else { est.orden = c; est.dir = c === "nombre" || c === "codigo" ? 1 : -1; }
        est.pag = 1; render();
      });
    });
  }
  function paginador(total, est, id, unidad) {
    var paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
    if (est.pag > paginas) est.pag = paginas;
    if (total <= POR_PAGINA) return '<div class="ad-pager"><span>' + plural(total, unidad[0], unidad[1]) + "</span></div>";
    return '<div class="ad-pager"><span>' + ((est.pag - 1) * POR_PAGINA + 1) + "–" + Math.min(total, est.pag * POR_PAGINA) + " de " + total + " " + unidad[1] + "</span><div>" +
      '<button data-pg="' + id + '" data-d="-1"' + (est.pag <= 1 ? " disabled" : "") + ">‹ Anterior</button><span>Página " + est.pag + " de " + paginas + "</span>" +
      '<button data-pg="' + id + '" data-d="1"' + (est.pag >= paginas ? " disabled" : "") + ">Siguiente ›</button></div></div>";
  }
  function enlazarPaginador(cont, id, est) {
    cont.querySelectorAll('[data-pg="' + id + '"]').forEach(function (b) { b.addEventListener("click", function () { est.pag += Number(b.dataset.d); render(); window.scrollTo({ top: 0, behavior: "smooth" }); }); });
  }
  function pagina(lista, est) { return lista.slice((est.pag - 1) * POR_PAGINA, est.pag * POR_PAGINA); }
  function enlazarBuscador(id, fijar) {
    var campo = $(id); if (!campo) return;
    campo.addEventListener("input", function () {
      fijar(campo.value);
      var pos = campo.selectionStart;
      render();
      var nc = $(id);
      if (nc) { nc.focus(); try { nc.setSelectionRange(pos, pos); } catch (e) {} }
    });
  }
  function filasClicables(cont, fn) {
    cont.querySelectorAll("tr.fila-link").forEach(function (tr) {
      tr.addEventListener("click", function (e) { if (e.target.closest("button,a")) return; fn(tr.dataset.k); });
      tr.addEventListener("keydown", function (e) { if (e.key === "Enter" && e.target === tr) fn(tr.dataset.k); });
    });
  }

  /* ---------- ventanas flotantes ---------- */
  function cerrarPops() {
    document.querySelectorAll(".ad-pop").forEach(function (p) { p.classList.add("hidden"); });
    document.querySelectorAll("[aria-expanded='true']").forEach(function (b) { if (b.id !== "adAbrirMenu") b.setAttribute("aria-expanded", "false"); });
  }
  document.addEventListener("click", function (e) { if (!e.target.closest(".ad-menu")) cerrarPops(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") { cerrarPops(); cerrarDrawer(); cerrarMenu(); } });

  /* ---------- calendario propio (atajos + mes con rango) ---------- */
  function controlFechas(id, r) {
    return '<div class="ad-menu"><button class="ad-fecha" id="' + id + '" aria-haspopup="dialog" aria-expanded="false">' + ICO.cal +
      "<span>" + esc(nombreRango(r)) + '</span><span class="flecha" aria-hidden="true">▾</span></button>' +
      '<div class="ad-pop ad-pop-fechas ad-cal hidden" id="' + id + 'Pop" role="dialog" aria-label="Elegir fechas"></div></div>';
  }
  function enlazarFechas(id, r, alCambiar) {
    var boton = $(id), pop = $(id + "Pop");
    if (!boton) return;
    var l0 = limites(r);
    var tmp = { a: r.clave === "propio" ? r.desde : l0[0], b: r.clave === "propio" ? r.hasta : (l0[1] ? sumarDias(l0[1], -1) : null) };
    tmp.mes = inicioMes(tmp.b || new Date());
    var DIAS = ["L", "M", "M", "J", "V", "S", "D"];
    function pintar() {
      var hoy = inicioDia(new Date()), inicio = lunes(tmp.mes), celdas = "";
      for (var i = 0; i < 42; i++) {
        var d = sumarDias(inicio, i), cl = [];
        if (d.getMonth() !== tmp.mes.getMonth()) cl.push("fuera");
        if (mismoDia(d, hoy)) cl.push("hoy");
        var a = tmp.a && inicioDia(tmp.a), b = tmp.b && inicioDia(tmp.b);
        if (a && mismoDia(d, a)) cl.push("ini");
        if (b && mismoDia(d, b)) cl.push("fin");
        if (a && b && d > a && d < b) cl.push("rango");
        celdas += '<button type="button" class="' + cl.join(" ") + '" data-dia="' + isoLocal(d) + '" aria-label="' + esc(d.toLocaleDateString("es-PE", { weekday: "long", day: "numeric", month: "long", year: "numeric" })) + '"><span>' + d.getDate() + "</span></button>";
      }
      var txt = tmp.a ? (tmp.b && !mismoDia(tmp.a, tmp.b) ? fecha(tmp.a) + " – " + fecha(tmp.b) : fecha(tmp.a)) : "Elige el primer día";
      pop.innerHTML =
        '<div class="ad-cal-atajos">' + PRESETS.map(function (p) { return '<button type="button" data-pre="' + p[0] + '" class="' + (r.clave === p[0] ? "on" : "") + '">' + p[1] + "</button>"; }).join("") + "</div>" +
        '<div class="ad-cal-mes"><div class="ad-cal-cab"><button type="button" data-mes="-1" aria-label="Mes anterior">‹</button><b>' +
          esc((function (t) { return t.charAt(0).toUpperCase() + t.slice(1); })(tmp.mes.toLocaleDateString("es-PE", { month: "long", year: "numeric" }))) + '</b><button type="button" data-mes="1" aria-label="Mes siguiente">›</button></div>' +
          '<div class="ad-cal-sem">' + DIAS.map(function (x) { return "<span>" + x + "</span>"; }).join("") + "</div>" +
          '<div class="ad-cal-dias">' + celdas + "</div>" +
          '<div class="ad-cal-pie"><small>' + esc(txt) + '</small><div><button type="button" class="btn btn-ghost-dark btn-sm" data-cal="no">Cancelar</button>' +
          '<button type="button" class="btn btn-primary btn-sm" data-cal="ok"' + (tmp.a ? "" : " disabled") + ">Aplicar</button></div></div></div>";
    }
    pop.addEventListener("click", function (e) {
      var t = e.target.closest("button");
      if (!t) return;
      e.stopPropagation();
      if (t.dataset.pre) { r.clave = t.dataset.pre; delete r.desde; delete r.hasta; cerrarPops(); alCambiar(); return; }
      if (t.dataset.mes) { tmp.mes = new Date(tmp.mes.getFullYear(), tmp.mes.getMonth() + Number(t.dataset.mes), 1); pintar(); return; }
      if (t.dataset.dia) {
        var p = t.dataset.dia.split("-"), d = new Date(+p[0], +p[1] - 1, +p[2]);
        if (!tmp.a || tmp.b) { tmp.a = d; tmp.b = null; }
        else if (d < tmp.a) { tmp.b = tmp.a; tmp.a = d; }
        else tmp.b = d;
        pintar();
        var foco = pop.querySelector('[data-dia="' + isoLocal(d) + '"]'); if (foco) foco.focus();
        return;
      }
      if (t.dataset.cal === "no") { cerrarPops(); boton.focus(); return; }
      if (t.dataset.cal === "ok" && tmp.a) { r.clave = "propio"; r.desde = tmp.a; r.hasta = tmp.b || tmp.a; cerrarPops(); alCambiar(); }
    });
    boton.addEventListener("click", function () {
      var abrir = pop.classList.contains("hidden");
      cerrarPops();
      if (abrir) { pintar(); pop.classList.remove("hidden"); boton.setAttribute("aria-expanded", "true"); var f = pop.querySelector(".on") || pop.querySelector("button"); if (f) f.focus(); }
    });
  }

  /* ---------- agrupar operaciones por día, semana o mes ---------- */
  function agrupar(lista, gran, desde, hasta) {
    var cursor = gran === "mes" ? inicioMes(desde) : gran === "semana" ? lunes(desde) : inicioDia(desde), cubos = [];
    function sig(d) { return gran === "mes" ? new Date(d.getFullYear(), d.getMonth() + 1, 1) : sumarDias(d, gran === "semana" ? 7 : 1); }
    while (cursor < hasta && cubos.length < 400) { var fin = sig(cursor); cubos.push({ desde: cursor, hasta: fin, n: 0, comp: 0, canc: 0, pend: 0, monto: 0, comision: 0, neto: 0 }); cursor = fin; }
    lista.forEach(function (o) {
      var t = new Date(o.creado_en);
      for (var i = 0; i < cubos.length; i++) {
        var c = cubos[i];
        if (t >= c.desde && t < c.hasta) {
          c.n++;
          if (completada(o)) { c.comp++; c.monto += Number(o.monto || 0); c.comision += Number(o.comision || 0); c.neto += Number(o.neto || 0); }
          else if (cancelada(o)) c.canc++;
          else if (pendiente(o)) c.pend++;
          break;
        }
      }
    });
    return cubos;
  }
  function etiquetaCubo(c, gran, larga) {
    var otroAnio = c.desde.getFullYear() !== new Date().getFullYear();
    if (gran === "mes") return larga ? c.desde.toLocaleDateString("es-PE", { month: "long", year: "numeric" }) : mesCorto(c.desde) + (otroAnio ? " " + String(c.desde.getFullYear()).slice(-2) : "");
    if (gran === "semana") { var f = sumarDias(c.hasta, -1); return larga ? "Semana del " + c.desde.getDate() + " " + mesCorto(c.desde) + " al " + f.getDate() + " " + mesCorto(f) + " " + f.getFullYear() : c.desde.getDate() + " " + mesCorto(c.desde); }
    return larga ? c.desde.toLocaleDateString("es-PE", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : c.desde.getDate() + " " + mesCorto(c.desde);
  }
  function granularidad(pedida, desde, hasta) {
    var dias = Math.round((hasta - desde) / 864e5);
    var g = pedida === "auto" ? (dias <= 35 ? "dia" : dias <= 200 ? "semana" : "mes") : pedida;
    var nota = "";
    if (g === "dia" && dias > 92) { g = "semana"; nota = "Por días se muestran como máximo 3 meses: este periodo se agrupó por semana."; }
    return { gran: g, nota: nota };
  }

  /* ---------- gráfico de barras ---------- */
  function techo(v) { if (v <= 0) return 1; var e = Math.pow(10, Math.floor(Math.log10(v))), f = v / e; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * e; }
  function compacto(v, metrica) {
    if (metrica === "ops") return new Intl.NumberFormat("es-PE", { maximumFractionDigits: 0 }).format(v);
    return "S/ " + new Intl.NumberFormat("es-PE", { notation: "compact", maximumFractionDigits: 1 }).format(v);
  }
  function valorDe(c, metrica) { return metrica === "comision" ? c.comision : metrica === "ops" ? c.comp : c.monto; }
  function textoValor(v, metrica) { return metrica === "ops" ? plural(v, "operación", "operaciones") : dinero(v); }
  var nGraf = 0;
  function dibujarGrafico(id, cubos, gran, metrica) {
    var caja = $(id);
    if (!caja) return;
    var vals = cubos.map(function (c) { return valorDe(c, metrica); });
    var max = Math.max.apply(null, vals.concat([0]));
    if (!max) { caja.innerHTML = '<div class="ad-grafico-vacio">Todavía no hay operaciones completadas en este periodo.</div>'; return; }
    var W = Math.max(280, caja.clientWidth), H = 280, izq = 62, der = 10, arr = 26, aba = 30;
    var util = W - izq - der, alto = H - arr - aba, n = cubos.length;
    var slot = util / n, ancho = Math.max(4, Math.min(42, slot * 0.64)), top = techo(max);
    var paso = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(util / 64))));
    var iMax = vals.indexOf(max), conDatos = vals.filter(function (v) { return v > 0; });
    var prom = conDatos.length ? conDatos.reduce(function (a, b) { return a + b; }, 0) / conDatos.length : 0;
    var gid = "adGrad" + (++nGraf);
    var s = '<svg viewBox="0 0 ' + W + " " + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="' + esc(metrica === "ops" ? "Operaciones completadas por periodo" : "Monto por periodo") + '">' +
      '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#34d399"/><stop offset="1" stop-color="#16a34a"/></linearGradient></defs>';
    [0, 0.25, 0.5, 0.75, 1].forEach(function (f) {
      var y = arr + alto - alto * f;
      s += '<line class="' + (f === 0 ? "base" : "grid") + '" x1="' + izq + '" x2="' + (W - der) + '" y1="' + y + '" y2="' + y + '"/>' +
           (f === 0 || f === 0.5 || f === 1 ? '<text class="eje" x="' + (izq - 10) + '" y="' + (y + 3.5) + '" text-anchor="end">' + esc(compacto(top * f, metrica)) + "</text>" : "");
    });
    cubos.forEach(function (c, i) {
      var v = vals[i], x = izq + i * slot + (slot - ancho) / 2, h = (v / top) * alto, y = arr + alto - h, r = Math.min(6, h, ancho / 2), cx = izq + i * slot + slot / 2;
      s += '<g class="col" data-i="' + i + '"><line class="guia" x1="' + cx + '" x2="' + cx + '" y1="' + arr + '" y2="' + (arr + alto) + '"/>';
      if (h > 0) s += '<path class="barra" fill="url(#' + gid + ')" style="animation-delay:' + Math.min(i * 18, 400) + 'ms" d="M' + x + "," + (y + h) + "V" + (y + r) + "Q" + x + "," + y + " " + (x + r) + "," + y + "H" + (x + ancho - r) + "Q" + (x + ancho) + "," + y + " " + (x + ancho) + "," + (y + r) + "V" + (y + h) + 'Z"/>';
      if (i === iMax) s += '<text class="valor" x="' + cx + '" y="' + (y - 8) + '" text-anchor="middle">' + esc(compacto(v, metrica)) + "</text>";
      s += '<rect class="hit" x="' + (izq + i * slot) + '" y="' + arr + '" width="' + slot + '" height="' + alto + '" tabindex="0" aria-label="' + esc(etiquetaCubo(c, gran, true) + ": " + textoValor(v, metrica)) + '"/></g>';
      if (i % paso === 0) s += '<text class="eje" x="' + cx + '" y="' + (H - 9) + '" text-anchor="middle">' + esc(etiquetaCubo(c, gran, false)) + "</text>";
    });
    if (prom && conDatos.length > 2) {
      var yp = arr + alto - (prom / top) * alto;
      s += '<line class="prom" x1="' + izq + '" x2="' + (W - der) + '" y1="' + yp + '" y2="' + yp + '"/>' +
           '<text class="prom-txt" x="' + (W - der) + '" y="' + (yp - 6) + '" text-anchor="end">promedio ' + esc(compacto(prom, metrica)) + "</text>";
    }
    caja.innerHTML = s + "</svg>";
    var tip = document.createElement("div");
    tip.className = "ad-tip hidden";
    caja.appendChild(tip);
    function mostrar(g) {
      var c = cubos[+g.dataset.i], rc = g.querySelector(".hit").getBoundingClientRect(), rb = caja.getBoundingClientRect();
      var barra = g.querySelector(".barra"), topY = barra ? barra.getBoundingClientRect().top : rc.bottom;
      caja.querySelectorAll("g.col.on").forEach(function (x) { x.classList.remove("on"); });
      g.classList.add("on");
      tip.textContent = "";
      var b = document.createElement("b"); b.textContent = textoValor(valorDe(c, metrica), metrica);
      var l1 = document.createElement("span"); l1.textContent = etiquetaCubo(c, gran, true);
      var l2 = document.createElement("span");
      l2.textContent = metrica === "ops" ? ("Efectivizado " + dinero(c.monto) + " · comisión " + dinero(c.comision)) : (plural(c.comp, "operación completada", "operaciones completadas") + (metrica === "monto" ? " · comisión " + dinero(c.comision) : " · efectivizado " + dinero(c.monto)));
      tip.appendChild(b); tip.appendChild(l1); tip.appendChild(l2);
      tip.classList.remove("hidden");
      var x = rc.left - rb.left + rc.width / 2;
      x = Math.max(tip.offsetWidth / 2 + 4, Math.min(rb.width - tip.offsetWidth / 2 - 4, x));
      tip.style.left = x + "px";
      tip.style.top = Math.max(tip.offsetHeight + 4, topY - rb.top - 10) + "px";
    }
    function ocultar() { tip.classList.add("hidden"); caja.querySelectorAll("g.col.on").forEach(function (x) { x.classList.remove("on"); }); }
    caja.querySelectorAll("g.col").forEach(function (g) {
      g.addEventListener("pointerenter", function () { mostrar(g); });
      g.addEventListener("focusin", function () { mostrar(g); });
      g.addEventListener("focusout", ocultar);
    });
    caja.addEventListener("pointerleave", ocultar);
  }
  /* dona: estado de las operaciones (colores de estado + texto, nunca solo color) */
  function dona(partes) {
    var total = partes.reduce(function (a, p) { return a + p.n; }, 0);
    if (!total) return '<div class="ad-grafico-vacio" style="min-height:150px">Sin operaciones en este periodo.</div>';
    var R = 58, C = 2 * Math.PI * R, acum = 0, segs = "";
    partes.forEach(function (p) {
      if (!p.n) return;
      var largo = (p.n / total) * C, hueco = partes.filter(function (x) { return x.n; }).length > 1 ? 2.5 : 0;
      segs += '<circle class="seg" cx="75" cy="75" r="' + R + '" fill="none" stroke="' + p.color + '" stroke-width="16" stroke-dasharray="' + Math.max(0, largo - hueco) + " " + (C - Math.max(0, largo - hueco)) + '" stroke-dashoffset="' + (-acum) + '" transform="rotate(-90 75 75)"><title>' + esc(p.nombre + ": " + p.n) + "</title></circle>";
      acum += largo;
    });
    return '<div class="ad-dona"><svg viewBox="0 0 150 150" role="img" aria-label="Estado de las operaciones">' +
      '<circle cx="75" cy="75" r="' + R + '" fill="none" stroke="#eef3f0" stroke-width="16"/>' + segs +
      '<text class="centro-n" x="75" y="78" text-anchor="middle">' + total + '</text><text class="centro-t" x="75" y="96" text-anchor="middle">operaciones</text></svg>' +
      '<ul class="ad-leyenda">' + partes.map(function (p) {
        return '<li><span class="mark" style="background:' + p.color + '"></span><span class="nom">' + esc(p.nombre) + "</span><b>" + p.n + "</b><small>" + Math.round((p.n / total) * 100) + "%</small></li>";
      }).join("") + "</ul></div>";
  }
  function barrasH(items, clic) {
    var max = Math.max.apply(null, items.map(function (i) { return i.v; }).concat([1]));
    return '<ul class="ad-barras">' + items.map(function (it, i) {
      var cuerpo = '<div class="fila"><span>' + esc(it.nombre) + "</span><b>" + esc(it.texto) + (it.extra ? "<small>" + esc(it.extra) + "</small>" : "") + '</b></div><div class="pista"><i style="width:' + Math.max(2, (it.v / max) * 100) + '%"></i></div>';
      return "<li>" + (clic ? '<button class="fila-btn" data-bar="' + i + '">' + cuerpo + "</button>" : cuerpo) + "</li>";
    }).join("") + "</ul>";
  }
  var redibujo = null;
  window.addEventListener("resize", function () {
    clearTimeout(redibujo);
    redibujo = setTimeout(function () { graficos.forEach(function (g) { dibujarGrafico.apply(null, g); }); }, 150);
  });

  /* ---------- panel lateral: detalle de una operación ---------- */
  function cerrarDrawer() { var d = $("adDrawer"); if (d) d.remove(); }
  function pasosOpHTML(op) {
    var cerrada = cancelada(op);
    var l = [["Solicitada", op.creado_en, true], ["Pago recibido", op.pago_recibido_en, porDepositar(op) || completada(op)], ["Depositada", op.completada_en, completada(op)]];
    return '<ol class="ad-op-pasos' + (cerrada ? " cancelada" : "") + '">' + l.map(function (x, i) {
      var hecho = x[2] && !(cerrada && i > 0), actual = !cerrada && !x[2] && l[i - 1] && l[i - 1][2];
      return '<li class="' + (hecho ? "ok" : actual ? "actual" : "") + '"><span>' + (hecho ? "✓" : i + 1) + "</span><b>" + x[0] + "</b><small>" + (hecho && x[1] ? esc(fechaHora(x[1])) : actual ? "Pendiente" : "—") + "</small></li>";
    }).join("") + "</ol>" + (cerrada ? '<p class="ad-alerta-txt">Operación cancelada' + (op.cancelada_motivo ? ": " + esc(op.cancelada_motivo) : "") + ".</p>" : "");
  }
  function abrirOperacion(op) {
    cerrarDrawer();
    var c = op.user_id && datos.porId[op.user_id], cta = cuentaDe(op), coincide = mismoTitular(cta.titular, op.nombre);
    function fila(k, v, extra) { return "<div><dt>" + esc(k) + "</dt><dd>" + esc(v || "—") + (extra || "") + "</dd></div>"; }
    function copiar(v) { return puede("ver_cuentas") && v ? ' <button class="ad-copiar" data-copiar="' + esc(v) + '">Copiar</button>' : ""; }
    var acciones = "";
    if (porCobrar(op)) acciones = ((puede("cobrar") || puede("pagar")) ? '<button class="btn btn-outline-dark btn-sm" id="adDrCancelar">Cancelar</button>' : "") +
      (puede("cobrar") ? '<button class="btn btn-primary btn-sm" id="adDrCobrar">Pago recibido</button>' : "");
    if (porDepositar(op)) acciones = (puede("pagar") ? '<button class="btn btn-outline-dark btn-sm" id="adDrCancelar">Cancelar</button><button class="btn btn-primary btn-sm" id="adDrDepositar">Marcar depositado</button>' : "");
    var bg = document.createElement("div");
    bg.className = "ad-drawer-bg"; bg.id = "adDrawer";
    bg.innerHTML =
      '<aside class="ad-drawer" role="dialog" aria-modal="true" aria-labelledby="adDrTit">' +
        '<header><div><span class="ad-sub">Operación</span><h3 id="adDrTit">' + esc(op.codigo || "") + '</h3><div style="margin-top:8px">' + chip(op.estado) + "</div></div>" +
          '<button class="ad-cerrar" id="adDrCerrar" aria-label="Cerrar">×</button></header>' +
        '<div class="ad-drawer-cuerpo">' +
          pasosOpHTML(op) +
          '<div class="ad-drawer-total"><span>' + (completada(op) ? "Depositado al cliente" : porDepositar(op) ? "Por depositar al cliente" : porCobrar(op) ? "Cobrar a su tarjeta" : "Monto que iba a recibir") + "</span><b>" + dinero(porCobrar(op) ? op.monto : op.neto) + "</b></div>" +
          (op.canal === "whatsapp" ? '<div class="ad-aviso-wa">' + ICO.wa + "<div><b>Atendida por WhatsApp</b>" + (op.registrado_por ? "<span>Registrada por " + esc(op.registrado_por) + "</span>" : "") + (op.nota ? "<p>" + esc(op.nota) + "</p>" : "") + "</div></div>" : "") +
          '<p class="ad-bloque-tit">Cliente</p><dl class="ad-filas">' + fila("Nombre", op.nombre) + fila("DNI", op.documento) + fila("Celular", op.celular) + "</dl>" +
          '<p class="ad-bloque-tit">Dinero</p><dl class="ad-filas">' + fila("Cobrado a la tarjeta", dinero(op.monto)) + fila("Comisión", dinero(op.comision)) + fila("Recibe", dinero(op.neto)) + "</dl>" +
          '<p class="ad-bloque-tit">Tarjeta y cuenta de destino</p><dl class="ad-filas">' + fila("Tarjeta", (op.banco_tarjeta || "—") + " ···· " + (op.ultimos4 || "")) +
            fila("Banco de destino", [cta.banco, cta.tipo, cta.moneda].filter(Boolean).join(" · ")) + fila("Cuenta de destino", cta.numero, copiar(cta.numero)) + (cta.cci ? fila("CCI", cta.cci, copiar(cta.cci)) : "") +
            fila("Titular", cta.titular || "No registrado", coincide === true ? ' <span class="ad-chip ok">Coincide</span>' : coincide === false ? ' <span class="ad-chip err">No coincide</span>' : "") + "</dl>" +
          '<p class="ad-bloque-tit">Registro</p><dl class="ad-filas">' + fila("Solicitada", fechaHora(op.creado_en)) + fila("Pago recibido", op.pago_recibido_en ? fechaHora(op.pago_recibido_en) : "—") +
            fila("Depositada", op.completada_en ? fechaHora(op.completada_en) : "—") + (op.deposito_ref ? fila("N° de operación del depósito", op.deposito_ref) : "") + "</dl>" +
        "</div><footer>" +
          (c ? '<button class="btn btn-outline-dark btn-sm" id="adDrFicha">Ver ficha 360°</button>' : "") +
          (verContacto() && op.celular ? '<button class="btn btn-outline-dark btn-sm ad-wa" id="adDrWa">' + ICO.wa + " WhatsApp</button>" : "") +
          acciones +
        "</footer></aside>";
    document.body.appendChild(bg);
    bg.addEventListener("click", function (e) { if (e.target === bg) cerrarDrawer(); });
    $("adDrCerrar").addEventListener("click", cerrarDrawer);
    $("adDrCerrar").focus();
    enlazarCopiar(bg);
    if ($("adDrFicha")) $("adDrFicha").addEventListener("click", function () { cerrarDrawer(); abrirFicha(op.user_id); });
    if ($("adDrWa")) $("adDrWa").addEventListener("click", function () { waCliente(c ? c.perfil : { nombres: op.nombre, celular: op.celular }, c, porCobrar(op) ? "Datos de pago" : porDepositar(op) ? "Pago recibido" : "Saludo", op); });
    if ($("adDrCobrar")) $("adDrCobrar").addEventListener("click", function () { confirmarPagoRecibido(op); });
    if ($("adDrDepositar")) $("adDrDepositar").addEventListener("click", function () { confirmarDeposito(op); });
    if ($("adDrCancelar")) $("adDrCancelar").addEventListener("click", function () { confirmarCancelar(op); });
  }
  function enlazarCopiar(cont) {
    cont.querySelectorAll("[data-copiar]").forEach(function (b) {
      b.addEventListener("click", function (e) {
        e.stopPropagation();
        try { navigator.clipboard.writeText(b.dataset.copiar); IC.toast("Copiado: " + b.dataset.copiar, "ok"); } catch (er) { IC.toast("No se pudo copiar.", "err"); }
      });
    });
  }

  /* ---------- menú lateral en celulares ---------- */
  function cerrarMenu() { var a = $("adPanel"); if (a) a.classList.remove("menu-abierto"); }
  function irA(v) { vista = v; cerrarDrawer(); cerrarMenu(); render(); window.scrollTo({ top: 0, behavior: "smooth" }); }
  function abrirFicha(id) { fic.id = id; irA("ficha"); }

  /* ---------- eliminar a un cliente (solo administrador) ----------
     Orden seguro: 1) el servidor revisa (sin borrar nada), 2) se borran
     sus fotos de Storage, 3) el servidor borra la cuenta y, en cascada,
     todos sus datos. Si el paso 1 falla, no se toca nada.
     La protección real vive en supabase-eliminar-cliente.sql. */
  var ICO_PAPELERA = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
  async function listarFotos(prefijo, prof) {
    var r = await api("/storage/v1/object/list/" + BUCKET, { method: "POST", body: JSON.stringify({ prefix: prefijo, limit: 1000, offset: 0 }) }) || [];
    var out = [];
    for (var i = 0; i < r.length; i++) {
      var x = r[i];
      if (!x || !x.name) continue;
      var ruta = prefijo + "/" + x.name;
      if (x.id === null || x.id === undefined) { if ((prof || 0) < 4) out = out.concat(await listarFotos(ruta, (prof || 0) + 1)); }
      else out.push(ruta);
    }
    return out;
  }
  async function borrarFotos(id) {
    var rutas = await listarFotos(id);
    for (var i = 0; i < rutas.length; i += 100) {
      await api("/storage/v1/object/" + BUCKET, { method: "DELETE", body: JSON.stringify({ prefixes: rutas.slice(i, i + 100) }) });
    }
    var quedan = rutas.length ? await listarFotos(id) : [];
    if (quedan.length) throw new Error("No se pudieron borrar " + plural(quedan.length, "foto", "fotos") + ". Revisa que ejecutaste supabase-eliminar-cliente.sql en Supabase.");
    return rutas.length;
  }
  function errorEliminar(e) {
    if (faltaFuncion(e)) return "Primero ejecuta supabase-eliminar-cliente.sql en Supabase (una sola vez).";
    return (e && e.message) || "Error de conexión. Inténtalo de nuevo.";
  }
  async function revisarEliminacion(c) {
    return api("/rest/v1/rpc/admin_eliminar_cliente", { method: "POST", body: JSON.stringify({ p_id: c.id, p_documento: String(c.perfil.documento || ""), p_solo_revisar: true }) });
  }
  async function pedirEliminarCliente(c) {
    if (!esAdmin()) return;
    if (eq.lista === null) { try { await cargarEquipo(); } catch (e) {} }
    var p = c.perfil, dni = String(p.documento || "").trim(), comp = c.ops.filter(completada), pp = c.ops.filter(pendiente);
    var deEquipo = (eq.lista || []).some(function (t) { return t.id === c.id; });
    if (deEquipo || pp.length) {
      IC.modal({ title: "Todavía no se puede eliminar",
        html: "<p>" + (deEquipo
          ? "<b>" + esc(nombre(c)) + "</b> es parte de tu equipo. Primero quítale el acceso en <b>Equipo y accesos</b>."
          : "<b>" + esc(nombre(c)) + "</b> tiene " + plural(pp.length, "operación por pagar", "operaciones por pagar") + ". Cancélalas o márcalas como pagadas antes de eliminarlo.") + "</p>",
        actions: [{ label: "Entendido", cls: "btn-primary" }] });
      return;
    }
    var nFotos = c.docs.length * 3 + c.tarjetas.length;
    var lista = [
      ["Su cuenta", "ya no podrá entrar"],
      ["DNI y selfie", c.docs.length ? plural(c.docs.length, "envío", "envíos") : "no subió"],
      ["Tarjetas", c.tarjetas.length ? String(c.tarjetas.length) : "ninguna"],
      ["Cuentas bancarias", c.cuentas.length ? String(c.cuentas.length) : "ninguna"],
      ["Operaciones", c.ops.length ? String(c.ops.length) : "ninguna"],
      ["Notas internas", c.notas.length ? String(c.notas.length) : "ninguna"]
    ];
    IC.modal({
      title: "Eliminar a " + nombre(c),
      html: '<p class="muted">Se borra para siempre, también en Supabase:</p>' +
        '<dl class="ad-filas ad-borrar-lista">' + lista.map(function (x) { return "<div><dt>" + esc(x[0]) + "</dt><dd>" + esc(x[1]) + "</dd></div>"; }).join("") + "</dl>" +
        (nFotos ? '<p class="muted" style="font-size:.8rem;margin-top:6px">Sus fotos se borran de Storage antes que la cuenta.</p>' : "") +
        (comp.length ? '<ul class="ad-avisos" style="margin-top:12px"><li class="warn"><b>' + plural(comp.length, "operación completada", "operaciones completadas") + " por " + esc(dinero(sumar(comp, "monto"))) +
          '</b> dejarán de contar en el Dashboard y en tus reportes. Descárgalas antes si las necesitas para tu contabilidad.<br><button type="button" class="btn btn-outline-dark btn-sm" id="adBorrarExcel" style="margin-top:8px">' + ICO.excel + " Descargar sus operaciones</button></li></ul>" : "") +
        '<p class="muted" style="margin-top:10px;font-size:.8rem">Sus reclamos del Libro de Reclamaciones se conservan. La Auditoría registra quién lo eliminó.</p>' +
        '<div class="field mt-8"><label for="adBorrarDni">Para confirmar, escribe su número de documento: <b>' + esc(dni) + "</b></label>" +
        '<input id="adBorrarDni" inputmode="numeric" autocomplete="off" spellcheck="false" maxlength="20" placeholder="' + esc(dni) + '"></div>' +
        '<p class="form-error hidden" id="adBorrarErr" role="alert"></p>',
      actions: [{ label: "Volver", cls: "btn-outline-dark" },
        { label: "Eliminar para siempre", cls: "btn-danger", keepOpen: true, onClick: function (b) { eliminarCliente(c, b); } }]
    });
    var inp = $("adBorrarDni"), btnOk = null;
    document.querySelectorAll("#modalBg button").forEach(function (x) { if (/Eliminar para siempre/.test(x.textContent)) btnOk = x; });
    function revisar() { if (btnOk) btnOk.disabled = inp.value.replace(/\s/g, "") !== dni.replace(/\s/g, ""); }
    if (inp) { inp.addEventListener("input", revisar); setTimeout(function () { inp.focus(); }, 50); }
    revisar();
    if ($("adBorrarExcel")) $("adBorrarExcel").addEventListener("click", function () {
      descargarCSV("operaciones-" + (dni || "cliente") + "-" + isoLocal(new Date()), filasOperaciones(c.ops));
    });
  }
  async function eliminarCliente(c, b) {
    var err = $("adBorrarErr"), inp = $("adBorrarDni"), dni = String(c.perfil.documento || "").trim();
    function mal(t) { if (err) { err.textContent = t; err.classList.remove("hidden"); } b.disabled = false; b.textContent = "Eliminar para siempre"; if (inp) inp.disabled = false; }
    if (!inp || inp.value.replace(/\s/g, "") !== dni.replace(/\s/g, "")) return mal("El documento no coincide.");
    if (ocupado) return;
    ocupado = true; b.disabled = true; inp.disabled = true; if (err) err.classList.add("hidden");
    try {
      b.textContent = "Revisando...";
      await revisarEliminacion(c);
      b.textContent = "Borrando fotos...";
      var n = await borrarFotos(c.id);
      b.textContent = "Borrando la cuenta...";
      await api("/rest/v1/rpc/admin_eliminar_cliente", { method: "POST", body: JSON.stringify({ p_id: c.id, p_documento: dni, p_solo_revisar: false }) });
      IC.closeModal();
      IC.toast(nombre(c) + " fue eliminado" + (n ? " junto con " + plural(n, "foto", "fotos") : "") + ".", "ok");
      ocupado = false;
      try { await cargar(); } catch (e) {}
      irA("clientes");
    } catch (e) {
      ocupado = false;
      mal(errorEliminar(e));
    }
  }

  /* ======================= PANTALLAS ======================= */

  /* ---------- Dashboard ejecutivo ---------- */
  function delta(act, ant) {
    if (ant == null) return "";
    if (!ant && !act) return '<span class="ad-delta igual">= 0%</span>';
    if (!ant) return '<span class="ad-delta sube">▲ nuevo</span>';
    var p = Math.round(((act - ant) / ant) * 100);
    if (p === 0) return '<span class="ad-delta igual">= 0%</span>';
    return '<span class="ad-delta ' + (p > 0 ? "sube" : "baja") + '">' + (p > 0 ? "▲ " : "▼ ") + Math.abs(p) + "%</span>";
  }
  function kpi(icono, titulo, valor, nota, clase) {
    return '<div class="ad-kpi' + (clase ? " " + clase : "") + '"><div class="tit"><i>' + icono + "</i>" + esc(titulo) + "</div><b>" + valor + "</b><small>" + nota + "</small></div>";
  }
  function vistaInicio(cont) {
    var l = limitesEfectivos(dash.rango), conAnterior = dash.rango.clave !== "todo";
    var la = [new Date(l[0].getTime() - (l[1] - l[0])), l[0]];
    var enR = datos.ops.filter(function (o) { return enLimites(o.creado_en, l); });
    var enA = conAnterior ? datos.ops.filter(function (o) { return enLimites(o.creado_en, la); }) : [];
    var comp = enR.filter(completada), compA = enA.filter(completada);
    var nuevos = datos.clientes.filter(function (c) { return enLimites(c.perfil.creado_en, l); });
    var nuevosA = conAnterior ? datos.clientes.filter(function (c) { return enLimites(c.perfil.creado_en, la); }).length : null;
    var ticket = comp.length ? sumar(comp, "monto") / comp.length : 0;
    var vs = conAnterior ? " vs. periodo anterior" : "desde el inicio";

    var g = granularidad(dash.gran, l[0], l[1]);
    var cubos = agrupar(comp, g.gran, l[0], l[1]);

    /* embudo de los clientes que se registraron en el periodo */
    var conDni = nuevos.filter(function (c) { return c.docs.length; }).length;
    var verif = nuevos.filter(function (c) { return estadoIdentidad(c) === "verificado"; }).length;
    var conOp = nuevos.filter(function (c) { return c.ops.length; }).length;
    var conPago = nuevos.filter(function (c) { return c.ops.some(completada); }).length;
    var pct = function (n) { return nuevos.length ? Math.round((n / nuevos.length) * 100) + "%" : "—"; };

    /* mejores clientes del periodo */
    var porCliente = {};
    comp.forEach(function (o) { var k = o.user_id || o.documento; porCliente[k] = porCliente[k] || { id: o.user_id, nombre: o.nombre, monto: 0, n: 0 }; porCliente[k].monto += Number(o.monto || 0); porCliente[k].n++; });
    var top = Object.keys(porCliente).map(function (k) { return porCliente[k]; }).sort(function (a, b) { return b.monto - a.monto; }).slice(0, 5);

    /* lo que requiere atención (ahora mismo, no depende del periodo) */
    var items = datos.pendientes.map(function (p) {
        var esId = p.clase === "identidad";
        return { f: p.fila.creado_en, tipo: "rev", p: p, quien: nombre(p.cliente), accion: esId ? "Revisar identidad" : "Revisar tarjeta",
                 det: esId ? "DNI y selfie" : [p.fila.banco, p.fila.ultimos4 ? "····" + p.fila.ultimos4 : ""].filter(Boolean).join(" ") };
      })
      .concat(datos.ops.filter(pendiente).map(function (o) {
        var dep = porDepositar(o);
        return { f: dep ? (o.pago_recibido_en || o.creado_en) : o.creado_en, tipo: "pago", o: o, quien: o.nombre || "Cliente", accion: dep ? "Depositar" : "Confirmar pago", det: o.codigo || "", m: dinero(dep ? o.neto : o.monto) };
      }))
      .sort(function (a, b) { return new Date(a.f) - new Date(b.f); });

    cont.innerHTML =
      '<div class="ad-kpis">' +
        kpi(ICO.soles, "Efectivizado", dinero(sumar(comp, "monto")), (conAnterior ? delta(sumar(comp, "monto"), sumar(compA, "monto")) : "") + esc(vs)) +
        kpi(ICO.estrella, "Comisiones ganadas", dinero(sumar(comp, "comision")), (conAnterior ? delta(sumar(comp, "comision"), sumar(compA, "comision")) : "") + esc(vs), "oscuro") +
        kpi(ICO.check, "Operaciones completadas", String(comp.length), (conAnterior ? delta(comp.length, compA.length) : "") + "ticket promedio " + esc(dinero(ticket))) +
        kpi(ICO.persona, "Clientes nuevos", String(nuevos.length), (conAnterior ? delta(nuevos.length, nuevosA) : "") + esc(vs)) +
      "</div>" +
      '<div class="ad-grid ad-g-2-1 ad-g-dash ad-espacio-abajo">' +
        '<section class="ad-card"><div class="ad-card-tit"><div><h3>' + { monto: "Monto efectivizado", comision: "Comisiones ganadas", ops: "Operaciones completadas" }[dash.metrica] + "</h3><p>" + esc(nombreRango(dash.rango)) + " · por " + { dia: "día", semana: "semana", mes: "mes" }[g.gran] + "</p></div>" +
          '<div class="der">' + seg("adDashMet", [["monto", "Monto"], ["comision", "Comisión"], ["ops", "Operaciones"]], dash.metrica) +
          seg("adDashGran", [["dia", "Días"], ["semana", "Semanas"], ["mes", "Meses"]], g.gran) + "</div></div>" +
          '<div class="ad-grafico" id="adGrafDash"></div>' + (g.nota ? '<p class="ad-nota-graf">' + esc(g.nota) + "</p>" : "") + "</section>" +
        '<section class="ad-card"><div class="ad-card-tit"><div><h3>Requiere atención</h3><p>' + (items.length ? plural(items.length, "pendiente", "pendientes") + " ahora · primero lo más antiguo" : "Nada pendiente ahora") + "</p></div></div>" +
          (items.length ? '<ul class="ad-lista">' + items.slice(0, 7).map(function (it, i) {
            var tarde = (Date.now() - new Date(it.f)) / 36e5 > 24;
            return '<li><button data-at="' + i + '" aria-label="' + esc(it.accion + ": " + it.quien) + '"><span class="ic' + (it.tipo === "rev" ? " id" : "") + '">' + (it.tipo === "rev" ? ICO.doc : ICO.deposito) + "</span>" +
              '<span class="txt"><span class="fila1"><b class="nom">' + esc(it.quien) + "</b>" + (it.m ? '<b class="monto">' + esc(it.m) + "</b>" : "") + "</span>" +
                '<span class="meta"><em class="accion ' + it.tipo + '">' + esc(it.accion) + "</em>" +
                '<span class="det">' + (it.det ? esc(it.det) + " · " : "") + '<span class="cuando' + (tarde ? " tarde" : "") + '">' + esc(hace(it.f)) + "</span></span></span></span>" +
              ICO.chev + "</button></li>";
          }).join("") + "</ul>" + (items.length > 7 ? '<p class="ad-sub" style="margin-top:8px">y ' + (items.length - 7) + " más</p>" : "")
          : '<div class="ad-todo-ok"><b>✓</b>Todo al día</div>') + "</section>" +
      "</div>" +
      '<div class="ad-grid ad-g-3">' +
        '<section class="ad-card"><div class="ad-card-tit"><div><h3>Estado de las operaciones</h3><p>Solicitadas en el periodo</p></div></div>' +
          dona([{ nombre: "Depositadas", n: comp.length, color: "#22c55e" }, { nombre: "Esperando pago", n: enR.filter(porCobrar).length, color: "#f59e0b" }, { nombre: "Por depositar", n: enR.filter(porDepositar).length, color: "#0ea5e9" }, { nombre: "Canceladas", n: enR.filter(cancelada).length, color: "#ef4444" }]) + "</section>" +
        '<section class="ad-card"><div class="ad-card-tit"><div><h3>Embudo de clientes</h3><p>De los ' + plural(nuevos.length, "cliente nuevo", "clientes nuevos") + " del periodo</p></div></div>" +
          (nuevos.length ? barrasH([
            { nombre: "Se registraron", v: nuevos.length, texto: String(nuevos.length), extra: "100%" },
            { nombre: "Subieron su DNI", v: conDni, texto: String(conDni), extra: pct(conDni) },
            { nombre: "Identidad verificada", v: verif, texto: String(verif), extra: pct(verif) },
            { nombre: "Pidieron una operación", v: conOp, texto: String(conOp), extra: pct(conOp) },
            { nombre: "Completaron una operación", v: conPago, texto: String(conPago), extra: pct(conPago) }
          ]) : '<div class="ad-grafico-vacio" style="min-height:150px">Sin clientes nuevos en este periodo.</div>') + "</section>" +
        '<section class="ad-card"><div class="ad-card-tit"><div><h3>Mejores clientes</h3><p>Por monto efectivizado en el periodo</p></div></div>' +
          (top.length ? barrasH(top.map(function (t) { return { nombre: t.nombre || "Cliente", v: t.monto, texto: dinero(t.monto), extra: plural(t.n, "op.", "ops.") }; }), true)
                      : '<div class="ad-grafico-vacio" style="min-height:150px">Sin operaciones completadas en este periodo.</div>') + "</section>" +
      "</div>";

    graficos = [["adGrafDash", cubos, g.gran, dash.metrica]];
    dibujarGrafico("adGrafDash", cubos, g.gran, dash.metrica);
    enlazarSeg("adDashMet", function (v) { dash.metrica = v; render(); });
    enlazarSeg("adDashGran", function (v) { dash.gran = v; render(); });
    cont.querySelectorAll("[data-at]").forEach(function (b) {
      b.addEventListener("click", function () { var it = items[+b.dataset.at]; if (it.tipo === "pago") abrirOperacion(it.o); else { pend.tipo = "todo"; pend.paso = "verificar"; irA("pendientes"); } });
    });
    cont.querySelectorAll("[data-bar]").forEach(function (b) {
      b.addEventListener("click", function () { var t = top[+b.dataset.bar]; if (t && t.id && datos.porId[t.id]) abrirFicha(t.id); });
    });
  }

  /* ---------- Por revisar ---------- */
  function tarjetaPendiente(item, i, turno) {
    var c = item.cliente, p = (c && c.perfil) || {}, f = item.fila, esId = item.clase === "identidad";
    var bloqueada = !esId && (!c || estadoIdentidad(c) !== "verificado");
    var fotos = esId
      ? [["DNI — frente", f.dni_frontal, f.tiene_dni_frontal], ["DNI — reverso", f.dni_posterior, f.tiene_dni_posterior], ["Selfie con DNI", f.selfie, f.tiene_selfie]]
      : [["Tarjeta (frente) o estado de cuenta", f.foto_frontal, f.tiene_foto_frontal]].concat(f.foto_posterior || f.tiene_foto_posterior ? [["Tarjeta — reverso", f.foto_posterior, f.tiene_foto_posterior]] : []);
    function dato(k, v) { return "<div><dt>" + esc(k) + "</dt><dd>" + esc(v || "—") + "</dd></div>"; }
    var datosReg = dato("Nombre registrado", nombre(c)) + dato("Documento", (p.tipo_doc || "DNI") + " " + (p.documento || "")) +
      dato("Celular", p.celular) + dato("Cliente desde", p.creado_en ? fecha(p.creado_en) : "") +
      (esId ? "" : dato("Banco y marca", (f.banco || "") + " " + (f.marca || "")) + dato("Últimos 4", f.ultimos4) + dato("Titular en la tarjeta", f.titular));
    var espera = (Date.now() - new Date(f.creado_en)) / 36e5;
    return '<article class="ad-card ad-rev">' +
      '<header class="ad-rev-cab">' +
        '<div class="ad-rev-quien">' + (turno ? '<span class="ad-turno" title="Orden en la fila">#' + turno + "</span>" : "") + avatarHTML(nombre(c), null) + "<div>" +
          '<div class="ad-rev-linea"><span class="ad-tipo ' + (esId ? "t-id" : "t-card") + '">' + (esId ? "Identidad" : "Tarjeta") + "</span>" + chip(f.estado) +
            '<span class="ad-espera' + (espera > 24 ? " tarde" : "") + '">Esperando ' + esc(hace(f.creado_en).replace(/^hace /, "")) + "</span></div>" +
          "<h3>" + esc(nombre(c)) + "</h3></div></div>" +
        '<div class="ad-rev-der">' + (c ? atencionHTML(c, true) : "") + "</div>" +
      "</header>" +
      (bloqueada ? '<div class="ad-orden-aviso">' + ICO.mano + "<span><b>Primero su identidad.</b> " + (c && estadoIdentidad(c) === "en_revision" ? "Su DNI está en esta misma fila, más arriba: apruébalo antes que la tarjeta." : "Su DNI aún no está verificado: pídele que lo suba o lo corrija. Puedes rechazar la tarjeta, pero no aprobarla.") + "</span></div>" : "") +
      '<div class="ad-rev-cuerpo">' +
        '<div class="ad-rev-fotos' + (!verFotos() ? " sin" : fotos.length === 1 ? " una" : "") + '">' +
          (!verFotos()
            ? '<p class="ad-bloque-tit">Documentos recibidos</p><ul class="ad-recibidos">' + fotos.map(function (x) { return '<li class="' + (x[2] ? "si" : "no") + '">' + (x[2] ? "✓ " : "✗ ") + esc(x[0]) + "</li>"; }).join("") + "</ul>" +
              '<p class="ad-sub">Tu puesto no ve las fotos: las revisa ' + (puedeRevisar() ? "quien aprueba" : "Verificación o tu supervisor") + ".</p>"
            : fotos.map(function (x) { return '<figure><figcaption>' + esc(x[0]) + '</figcaption><div class="ad-foto" data-foto="' + esc(x[1] || "") + '"><span class="ad-cargando"></span></div></figure>'; }).join("")) +
        "</div>" +
        '<aside class="ad-rev-lado"><p class="ad-bloque-tit">Compara con lo registrado</p><dl class="ad-filas compacto">' + datosReg + "</dl>" +
          (puedeRevisar() ? listaControlHTML(item, i) : "") + "</aside>" +
      "</div>" +
      '<footer class="ad-acciones"><div class="ad-acciones-izq"><button class="btn btn-outline-dark btn-sm" data-ficha-p="' + i + '">Ver ficha 360°</button>' +
        (verContacto() && c ? '<button class="btn btn-outline-dark btn-sm ad-wa" data-wa="' + i + '" title="Escribir por WhatsApp" aria-label="Escribir por WhatsApp">' + ICO.wa + " WhatsApp</button>" : "") + "</div>" +
        (puedeRevisar()
          ? '<div class="ad-acciones-der"><button class="btn btn-danger btn-sm" data-no="' + i + '">Rechazar</button><button class="btn btn-primary btn-sm" data-si="' + i + '" disabled' + (bloqueada ? ' data-bloq="1" title="Primero verifica su identidad"' : ' title="Marca primero la lista de control"') + '>Aprobar</button></div>'
          : '<span class="ad-sub">Tu puesto no aprueba ni rechaza: avisa a Verificación o a tu supervisor.</span>') +
      "</footer></article>";
  }
  var CONTROL = {
    identidad: ["Las 3 fotos se ven nítidas y completas", "El DNI está vigente y es de una persona mayor de edad",
                "La selfie muestra a la misma persona sosteniendo su DNI", "Nombre y DNI coinciden con los de su registro"],
    tarjeta: ["Se ven el nombre y los últimos 4 dígitos", "El nombre coincide con el del cliente",
              "Banco y últimos 4 dígitos coinciden con lo registrado", "Los números completos están tapados"]
  };
  function listaControlHTML(item, i) {
    var l = CONTROL[item.clase === "identidad" ? "identidad" : "tarjeta"];
    return '<fieldset class="ad-control" data-control="' + i + '"><legend>Antes de aprobar, revisa:</legend>' +
      l.map(function (t, k) { return '<label><input type="checkbox" data-c="' + k + '"><span>' + esc(t) + "</span></label>"; }).join("") + "</fieldset>";
  }
  /* ---------- Bandeja de trabajo: verificar → confirmar pago → depositar ---------- */
  var PASOS_TRABAJO = [
    ["verificar", "1", "Verificar", "Identidad y tarjeta", "Verificación"],
    ["cobrar", "2", "Confirmar pago", "Cobro a su tarjeta", "Verificación o Tesorería"],
    ["depositar", "3", "Depositar", "Al cliente", "Tesorería"]
  ];
  function ordenVerificar(l) {
    var primero = {};
    l.forEach(function (p) { var k = p.fila.user_id, f = new Date(p.fila.creado_en).getTime(); if (!(k in primero) || f < primero[k]) primero[k] = f; });
    return l.slice().sort(function (a, b) {
      return (primero[a.fila.user_id] - primero[b.fila.user_id]) || ((a.clase === "identidad" ? 0 : 1) - (b.clase === "identidad" ? 0 : 1)) || (new Date(a.fila.creado_en) - new Date(b.fila.creado_en));
    });
  }
  function colas() {
    var t = function (o) { return new Date(o.pago_recibido_en || o.creado_en).getTime(); };
    return {
      verificar: ordenVerificar(datos.pendientes),
      cobrar: datos.ops.filter(porCobrar).sort(function (a, b) { return new Date(a.creado_en) - new Date(b.creado_en); }),
      depositar: datos.ops.filter(porDepositar).sort(function (a, b) { return t(a) - t(b); }),
      proceso: datos.clientes.map(function (c) { return { c: c, s: siguientePaso(c) }; }).filter(function (x) { return x.s.turno !== "listo"; })
    };
  }
  function miParte() { return { verificar: puedeRevisar(), cobrar: puede("cobrar"), depositar: puede("pagar") }; }
  function porHacer(q) {
    var m = miParte(), mio = 0, todo = q.verificar.length + q.cobrar.length + q.depositar.length;
    ["verificar", "cobrar", "depositar"].forEach(function (k) { if (m[k]) mio += q[k].length; });
    return (m.verificar || m.cobrar || m.depositar) ? mio : todo;
  }
  function guiaHTML(texto, nota) { return '<div class="ad-guia">' + ICO.check + "<div><p>" + texto + "</p>" + (nota ? '<p class="ad-guia-nota">' + esc(nota) + "</p>" : "") + "</div></div>"; }
  function vacioHTML(t, p) { return '<div class="ad-vacio"><div class="ad-vacio-ico">✓</div><h3>' + esc(t) + "</h3><p>" + esc(p) + "</p></div>"; }
  function vistaPendientes(cont) {
    var q = colas(), m = miParte(), orden = ["verificar", "cobrar", "depositar"];
    if (!pend.paso) pend.paso = orden.filter(function (k) { return m[k] && q[k].length; })[0] || orden.filter(function (k) { return q[k].length; })[0] || "proceso";
    cont.innerHTML =
      '<nav class="ad-flujo" aria-label="Pasos del trabajo">' + PASOS_TRABAJO.map(function (p, i) {
        var n = q[p[0]].length, on = pend.paso === p[0];
        return (i ? '<span class="ad-flujo-flecha" aria-hidden="true">' + ICO.chev + "</span>" : "") +
          '<button class="ad-flujo-paso' + (on ? " on" : "") + (m[p[0]] ? " mio" : "") + '" data-paso="' + p[0] + '"' + (on ? ' aria-current="step"' : "") + ">" +
          '<span class="num">' + p[1] + '</span><span class="txt"><b>' + p[2] + "</b><small>" + p[3] + " · " + p[4] + "</small></span>" +
          '<span class="cuenta' + (n ? "" : " cero") + '" aria-label="' + plural(n, "pendiente", "pendientes") + '">' + n + "</span></button>";
      }).join("") +
      '<button class="ad-flujo-paso aparte' + (pend.paso === "proceso" ? " on" : "") + '" data-paso="proceso"><span class="num">' + ICO.persona + '</span><span class="txt"><b>Clientes en proceso</b><small>Quién va en qué paso</small></span>' +
        '<span class="cuenta' + (q.proceso.length ? "" : " cero") + '">' + q.proceso.length + "</span></button></nav>" +
      '<div id="adBandeja"></div>';
    cont.querySelectorAll("[data-paso]").forEach(function (b) { b.addEventListener("click", function () { pend.paso = b.dataset.paso; pend.pag = 1; render(); }); });
    ({ verificar: bandejaVerificar, cobrar: bandejaCobrar, depositar: bandejaDepositar, proceso: bandejaProceso })[pend.paso]($("adBandeja"), q);
  }
  function bandejaVerificar(cont, q) {
    var P = datos.pendientes, todos = q.verificar, nId = todos.filter(function (p) { return p.clase === "identidad"; }).length;
    var guia = guiaHTML("Revisa en orden de llegada. De cada cliente, <b>primero su identidad y después su tarjeta</b>: una tarjeta no se aprueba si el DNI no está verificado.",
      puedeRevisar() ? null : "Tu puesto no aprueba ni rechaza: avisa a Verificación o a tu supervisor.");
    if (!todos.length) { cont.innerHTML = guia + vacioHTML("Nada por verificar", "Cuando un cliente suba su DNI o registre una tarjeta, aparecerá aquí."); return; }
    var lista = todos.filter(function (p) { return pend.tipo === "todo" || (pend.tipo === "id" ? p.clase === "identidad" : p.clase === "tarjeta"); });
    cont.innerHTML = guia +
      '<div class="ad-barra">' + seg("adPendTipo", [["todo", "Todo (" + todos.length + ")"], ["id", "Identidad (" + nId + ")"], ["tarj", "Tarjetas (" + (todos.length - nId) + ")"]], pend.tipo) +
        '<span class="ad-sub" style="margin-left:auto">Primero lo que más tiempo lleva esperando</span></div>' +
      (lista.length ? '<div class="ad-revision">' + lista.map(function (it) { return tarjetaPendiente(it, P.indexOf(it), todos.indexOf(it) + 1); }).join("") + "</div>" : vacioHTML("Nada en esta categoría", "Prueba con «Todo»."));
    enlazarSeg("adPendTipo", function (v) { pend.tipo = v; render(); });
    if (verFotos()) pintarFotos(cont);
    cont.querySelectorAll("[data-si]").forEach(function (b) { b.addEventListener("click", function () { accion(function () { return decidir(P[+b.dataset.si], true); }, b, "revisar"); }); });
    cont.querySelectorAll("[data-control]").forEach(function (f) {
      f.addEventListener("change", function () {
        var listo = Array.prototype.every.call(f.querySelectorAll("input"), function (x) { return x.checked; });
        var b = cont.querySelector('[data-si="' + f.dataset.control + '"]');
        if (b && !b.dataset.bloq) { b.disabled = !listo; b.title = listo ? "" : "Marca primero la lista de control"; }
      });
    });
    cont.querySelectorAll("[data-no]").forEach(function (b) { b.addEventListener("click", function () { pedirMotivo(P[+b.dataset.no]); }); });
    cont.querySelectorAll("[data-wa]").forEach(function (b) { b.addEventListener("click", function () { var it = P[+b.dataset.wa]; waCliente(it.cliente ? it.cliente.perfil : null, it.cliente, it.cliente ? siguientePaso(it.cliente).plantilla : null); }); });
    enlazarAtencion(cont);
    cont.querySelectorAll("[data-ficha-p]").forEach(function (b) { b.addEventListener("click", function () { var it = P[+b.dataset.fichaP]; if (it.cliente) abrirFicha(it.cliente.id); }); });
  }
  /* tarjeta de una operación en la fila de cobro o de depósito */
  function opCabHTML(o, i, cuando, tarde) {
    var c = o.user_id && datos.porId[o.user_id];
    return '<header class="ad-op-cab"><span class="ad-turno" title="Orden en la fila">#' + (i + 1) + "</span>" + avatarHTML(o.nombre || "Cliente", null) +
      '<div class="quien"><h3>' + esc(o.nombre || "Cliente") + '</h3><p><b>' + esc(o.codigo || "") + "</b>" + (o.canal === "whatsapp" ? ' <span class="ad-canal">' + ICO.wa + "WhatsApp</span>" : "") +
        (c && c.nivel && c.nivel !== "basico" ? ' <span class="ad-nivel ' + c.nivel + '">' + NIVEL[c.nivel] + "</span>" : "") + "</p></div>" +
      '<div class="ad-op-der"><span class="ad-espera' + (tarde ? " tarde" : "") + '">' + esc(cuando) + "</span>" + (c ? atencionHTML(c, true) : "") + "</div></header>";
  }
  function opBotonesIzq(o, i) {
    return '<div class="ad-acciones-izq"><button class="btn btn-outline-dark btn-sm" data-op-ver="' + i + '">Detalle</button>' +
      (verContacto() && o.celular ? '<button class="btn btn-outline-dark btn-sm ad-wa" data-op-wa="' + i + '">' + ICO.wa + " WhatsApp</button>" : "") + "</div>";
  }
  function bandejaCobrar(cont, q) {
    var l = q.cobrar;
    var guia = guiaHTML("<b>1.</b> Envía al cliente el link o los datos de pago por WhatsApp. <b>2.</b> Revisa que el pago llegó a tu cuenta de recaudo o a la pasarela. <b>3.</b> Pulsa «Pago recibido»: la operación pasa a Depositar.",
      puede("cobrar") ? null : "Tu puesto no confirma pagos: lo hacen Verificación, Tesorería o tu supervisor.");
    if (!l.length) { cont.innerHTML = guia + vacioHTML("No hay pagos por confirmar", "Cuando un cliente cree una operación, aparecerá aquí."); return; }
    cont.innerHTML = guia + '<div class="ad-cola">' + l.map(function (o, i) {
      return '<article class="ad-card ad-op">' + opCabHTML(o, i, "Solicitada " + hace(o.creado_en), (Date.now() - new Date(o.creado_en)) / 36e5 > 3) +
        '<div class="ad-op-montos"><div><span>Cobrar a su tarjeta</span><b>' + dinero(o.monto) + "</b><small>" + esc((o.banco_tarjeta || "—") + " ···· " + (o.ultimos4 || "")) + "</small></div>" +
          '<span class="ad-op-flecha" aria-hidden="true">' + ICO.chev + "</span>" +
          '<div><span>Después se deposita</span><b>' + dinero(o.neto) + "</b><small>Comisión " + dinero(o.comision) + "</small></div></div>" +
        '<footer class="ad-acciones">' + opBotonesIzq(o, i) + '<div class="ad-acciones-der">' +
          ((puede("cobrar") || puede("pagar")) ? '<button class="btn btn-outline-dark btn-sm" data-op-cancelar="' + i + '">Cancelar</button>' : "") +
          (puede("cobrar") ? '<button class="btn btn-primary btn-sm" data-op-cobrar="' + i + '">Pago recibido</button>' : "") + "</div></footer></article>";
    }).join("") + "</div>";
    enlazarCola(cont, l, "Datos de pago");
  }
  function bandejaDepositar(cont, q) {
    var l = q.depositar;
    var guia = guiaHTML("<b>1.</b> Copia la cuenta y transfiere <b>lo que recibe el cliente</b> (no el monto cobrado). <b>2.</b> Revisa que el titular de la cuenta sea el cliente. <b>3.</b> Pulsa «Marcar depositado» y escribe el N° de operación del banco.",
      puede("pagar") ? null : "Tu puesto no marca depósitos: lo hacen Tesorería o tu supervisor.");
    if (!l.length) { cont.innerHTML = guia + vacioHTML("No hay depósitos pendientes", "Cuando se confirme el pago de una operación, aparecerá aquí."); return; }
    cont.innerHTML = guia + '<div class="ad-cola">' + l.map(function (o, i) {
      var cta = cuentaDe(o), coincide = mismoTitular(cta.titular, o.nombre), desde = o.pago_recibido_en || o.creado_en;
      function dato(k, v, copiar) { return "<div><dt>" + esc(k) + "</dt><dd>" + esc(v || "—") + (copiar && v && puede("ver_cuentas") ? ' <button class="ad-copiar" data-copiar="' + esc(v) + '">Copiar</button>' : "") + "</dd></div>"; }
      return '<article class="ad-card ad-op deposito">' + opCabHTML(o, i, (o.pago_recibido_en ? "Pago confirmado " : "Solicitada ") + hace(desde), (Date.now() - new Date(desde)) / 36e5 > 2) +
        '<div class="ad-op-dep"><div class="ad-op-total"><span>Depositar</span><b>' + dinero(o.neto) + "</b><small>Se cobró " + dinero(o.monto) + " · comisión " + dinero(o.comision) + "</small></div>" +
          '<dl class="ad-filas compacto">' + dato("Banco", [cta.banco, cta.tipo, cta.moneda].filter(Boolean).join(" · ")) + dato("N° de cuenta", cta.numero, true) + (cta.cci ? dato("CCI", cta.cci, true) : "") +
            "<div><dt>Titular</dt><dd>" + esc(cta.titular || "No registrado") + (coincide === true ? ' <span class="ad-chip ok">Coincide</span>' : coincide === false ? ' <span class="ad-chip err">No coincide</span>' : ' <span class="ad-chip">Confírmalo</span>') + "</dd></div></dl></div>" +
        '<footer class="ad-acciones">' + opBotonesIzq(o, i) + '<div class="ad-acciones-der">' +
          (puede("pagar") ? '<button class="btn btn-outline-dark btn-sm" data-op-cancelar="' + i + '">Cancelar</button><button class="btn btn-primary btn-sm" data-op-depositar="' + i + '">Marcar depositado</button>' : "") +
        "</div></footer></article>";
    }).join("") + "</div>";
    enlazarCola(cont, l, "Pago recibido");
  }
  function enlazarCola(cont, l, plantilla) {
    function op(b, k) { return l[+b.dataset[k]]; }
    cont.querySelectorAll("[data-op-ver]").forEach(function (b) { b.addEventListener("click", function () { abrirOperacion(op(b, "opVer")); }); });
    cont.querySelectorAll("[data-op-wa]").forEach(function (b) { b.addEventListener("click", function () { var o = op(b, "opWa"), c = o.user_id && datos.porId[o.user_id]; waCliente(c ? c.perfil : { nombres: o.nombre, celular: o.celular }, c, plantilla, o); }); });
    cont.querySelectorAll("[data-op-cobrar]").forEach(function (b) { b.addEventListener("click", function () { confirmarPagoRecibido(op(b, "opCobrar")); }); });
    cont.querySelectorAll("[data-op-depositar]").forEach(function (b) { b.addEventListener("click", function () { confirmarDeposito(op(b, "opDepositar")); }); });
    cont.querySelectorAll("[data-op-cancelar]").forEach(function (b) { b.addEventListener("click", function () { confirmarCancelar(op(b, "opCancelar")); }); });
    enlazarCopiar(cont); enlazarAtencion(cont);
  }
  function bandejaProceso(cont, q) {
    var l = q.proceso, eq = l.filter(function (x) { return x.s.turno === "equipo"; }), cl = l.filter(function (x) { return x.s.turno === "cliente"; });
    if (!pend.proc) pend.proc = eq.length ? "equipo" : "cliente";
    var t = function (x) { return new Date(x.s.desde || 0).getTime(); };
    /* lo del equipo: primero lo más antiguo; lo del cliente: primero los más recientes (son los más fáciles de recuperar) */
    var vis = pend.proc === "equipo" ? eq.slice().sort(function (a, b) { return t(a) - t(b); })
            : (pend.proc === "cliente" ? cl : l).slice().sort(function (a, b) { return a.s.turno === b.s.turno ? t(b) - t(a) : (a.s.turno === "equipo" ? -1 : 1); });
    var pag = pagina(vis, pend);
    cont.innerHTML = guiaHTML("Los mismos 4 pasos que ve el cliente en su panel. <b>Le toca al equipo</b>: hay algo que verificar, cobrar o depositar. <b>Le toca al cliente</b>: escríbele para que avance; el mensaje ya viene listo.") +
      '<div class="ad-barra">' + seg("adProc", [["equipo", "Le toca al equipo (" + eq.length + ")"], ["cliente", "Le toca al cliente (" + cl.length + ")"], ["todos", "Todos (" + l.length + ")"]], pend.proc) + "</div>" +
      (vis.length ? '<div class="ad-tabla-wrap"><table class="ad-tabla cards ad-proceso"><thead><tr><th>Cliente</th><th>Progreso</th><th>Siguiente paso</th><th>Esperando</th><th></th></tr></thead><tbody>' +
        pag.map(function (x, i) {
          var boton = x.s.turno === "equipo" ? '<button class="btn btn-primary btn-sm" data-ir="' + i + '">' + esc(x.s.boton) + "</button>"
                    : (verContacto() && x.c.perfil.celular ? '<button class="btn btn-outline-dark btn-sm ad-wa" data-rec="' + i + '">' + ICO.wa + " Recordar</button>" : "");
          return '<tr class="fila-link" tabindex="0" data-k="' + i + '"><td data-label="Cliente"><b>' + esc(nombre(x.c)) + '</b><span class="ad-sub">' + esc((x.c.perfil.tipo_doc || "DNI") + " " + (x.c.perfil.documento || "")) + "</span></td>" +
            '<td data-label="Progreso">' + pasosMiniHTML(x.c) + "</td>" +
            '<td data-label="Siguiente paso">' + turnoHTML(x.s.turno) + '<span class="ad-sig">' + esc(x.s.texto) + "</span></td>" +
            '<td data-label="Esperando" class="fecha">' + esc(x.s.desde ? hace(x.s.desde).replace(/^hace /, "") : "—") + "</td>" +
            '<td data-label="">' + boton + "</td></tr>";
        }).join("") + "</tbody></table></div>" + paginador(vis.length, pend, "proc", ["cliente", "clientes"])
        : vacioHTML(pend.proc === "equipo" ? "Nada pendiente del equipo" : "Nadie en proceso", "Todo al día por aquí."));
    enlazarSeg("adProc", function (v) { pend.proc = v; pend.pag = 1; render(); });
    enlazarPaginador(cont, "proc", pend);
    filasClicables(cont, function (k) { abrirFicha(pag[+k].c.id); });
    cont.querySelectorAll("[data-ir]").forEach(function (b) {
      b.addEventListener("click", function () { var x = pag[+b.dataset.ir]; if (x.s.op) abrirOperacion(x.s.op); else { pend.paso = x.s.accion; render(); } });
    });
    cont.querySelectorAll("[data-rec]").forEach(function (b) { b.addEventListener("click", function () { var x = pag[+b.dataset.rec]; waCliente(x.c.perfil, x.c, x.s.plantilla); }); });
  }

  /* ---------- Clientes ---------- */
  function listaClientes() {
    var q = cli.q.trim().toLowerCase();
    var l = datos.clientes.filter(function (c) {
      var ide = estadoIdentidad(c);
      if (cli.filtro === "pendientes" && !(ide === "en_revision" || ide === "rechazado" || c.tarjetas.some(function (t) { return t.estado === "en_revision"; }))) return false;
      if (cli.filtro === "verificados" && ide !== "verificado") return false;
      if (cli.filtro === "sin_dni" && ide !== "sin_subir") return false;
      if (!q) return true;
      return (nombre(c) + " " + (c.perfil.documento || "") + " " + (c.perfil.celular || "") + " " + (c.perfil.email || "")).toLowerCase().indexOf(q) >= 0;
    });
    var f = { nombre: function (a, b) { return nombre(a).localeCompare(nombre(b), "es"); },
      registro: function (a, b) { return new Date(a.perfil.creado_en) - new Date(b.perfil.creado_en); },
      ops: function (a, b) { return a.ops.length - b.ops.length; },
      monto: function (a, b) { return sumar(a.ops.filter(completada), "monto") - sumar(b.ops.filter(completada), "monto"); } }[cli.orden];
    return l.sort(function (a, b) { return f(a, b) * cli.dir; });
  }
  function vistaClientes(cont) {
    if (!datos.clientes.length) { cont.innerHTML = '<div class="ad-vacio"><h3>Aún no hay clientes</h3><p>Aparecerán aquí en cuanto alguien se registre.</p></div>'; return; }
    var lista = listaClientes(), vis = pagina(lista, cli);
    var cuenta = function (fn) { return datos.clientes.filter(fn).length; };
    var filtros = [["todos", "Todos", datos.clientes.length],
      ["pendientes", "Por revisar", cuenta(function (c) { var i = estadoIdentidad(c); return i === "en_revision" || i === "rechazado" || c.tarjetas.some(function (t) { return t.estado === "en_revision"; }); })],
      ["verificados", "Verificados", cuenta(function (c) { return estadoIdentidad(c) === "verificado"; })],
      ["sin_dni", "Sin DNI", cuenta(function (c) { return estadoIdentidad(c) === "sin_subir"; })]];
    cont.innerHTML =
      '<div class="ad-barra"><div class="ad-buscador">' + ICO.buscar + '<input id="adBuscarCli" type="search" aria-label="Buscar clientes" placeholder="' + (esConsulta() ? "Buscar por nombre o DNI" : "Buscar por nombre, DNI, celular o correo") + '" value="' + esc(cli.q) + '"></div>' +
        '<div class="ad-filtros">' + filtros.map(function (f) { return '<button class="ad-filtro' + (cli.filtro === f[0] ? " on" : "") + '" data-f="' + f[0] + '">' + f[1] + '<span class="n">' + f[2] + "</span></button>"; }).join("") + "</div>" +
        (puede("exportar") ? '<button class="ad-boton-sec ad-excel" id="adExpCli">' + ICO.excel + "<span>Excel</span></button>" : "") + "</div>" +
      (lista.length
        ? '<div class="ad-tabla-wrap"><table class="ad-tabla cards"><thead><tr>' + th("Cliente", "nombre", cli) + th("Documento") + th("Celular") + th("Identidad") + th("Operaciones", "ops", cli, "centro") + th("Efectivizado", "monto", cli, "dinero") + th("Cliente desde", "registro", cli) + "</tr></thead><tbody>" +
            vis.map(function (c) {
              return '<tr class="fila-link" tabindex="0" data-k="' + esc(c.id) + '"><td data-label="Cliente"><div class="ad-celda-persona">' + avatarHTML(nombre(c), null, "chico") + "<div><b>" + esc(nombre(c)) + "</b>" + (c.perfil.email ? '<span class="ad-sub">' + esc(c.perfil.email) + "</span>" : "") + "</div></div></td>" +
                '<td class="nowrap" data-label="Documento">' + esc((c.perfil.tipo_doc || "DNI") + " " + (c.perfil.documento || "")) + '</td><td class="nowrap" data-label="Celular">' + esc(c.perfil.celular || "—") + "</td>" +
                '<td data-label="Identidad">' + chip(estadoIdentidad(c)) + '</td><td class="centro" data-label="Operaciones"><b>' + c.ops.length + "</b></td>" +
                '<td class="dinero" data-label="Efectivizado">' + dinero(sumar(c.ops.filter(completada), "monto")) + '</td><td class="fecha" data-label="Cliente desde">' + esc(fecha(c.perfil.creado_en)) + "</td></tr>";
            }).join("") + "</tbody></table></div>" + paginador(lista.length, cli, "cli", ["cliente", "clientes"])
        : '<div class="ad-vacio"><h3>Sin resultados</h3><p>Prueba con otro nombre o quita los filtros.</p></div>');
    enlazarBuscador("adBuscarCli", function (v) { cli.q = v; cli.pag = 1; });
    cont.querySelectorAll("[data-f]").forEach(function (b) { b.addEventListener("click", function () { cli.filtro = b.dataset.f; cli.pag = 1; render(); }); });
    if ($("adExpCli")) $("adExpCli").addEventListener("click", function () { descargarCSV("clientes-" + isoLocal(new Date()), filasClientes(lista)); });
    enlazarOrden(cont, cli); enlazarPaginador(cont, "cli", cli);
    filasClicables(cont, abrirFicha);
  }

  /* ---------- Ficha 360° del cliente ---------- */
  function vistaFicha(cont) {
    var c = datos.porId[fic.id];
    if (!c) { vista = "clientes"; render(); return; }
    var p = c.perfil, idn = c.docs[0], comp = c.ops.filter(completada), pp = c.ops.filter(pendiente);
    var ultimaOp = c.ops.slice().sort(function (a, b) { return new Date(b.creado_en) - new Date(a.creado_en); })[0];
    function fila(k, v) { return "<div><dt>" + esc(k) + "</dt><dd>" + esc(v || "—") + "</dd></div>"; }
    function fotosHTML(l) { return '<div class="ad-fotos">' + l.map(function (x) { return "<figure><figcaption>" + esc(x[0]) + '</figcaption><div class="ad-foto" data-foto="' + esc(x[1]) + '"><span class="ad-cargando"></span></div></figure>'; }).join("") + "</div>"; }

    var avisos = [];
    if (!idn) avisos.push(["", "Todavía no subió su DNI ni su selfie."]);
    else if (idn.estado === "en_revision") avisos.push(["warn", "Su identidad espera revisión desde " + fechaHora(idn.creado_en) + "."]);
    else if (idn.estado === "rechazado") avisos.push(["err", "Identidad rechazada" + (idn.motivo ? ": «" + idn.motivo + "»" : "") + "."]);
    c.tarjetas.filter(function (t) { return t.estado === "en_revision"; }).forEach(function (t) { avisos.push(["warn", "Tarjeta " + (t.banco || "") + " ····" + (t.ultimos4 || "") + " espera revisión."]); });
    if (pp.length) avisos.push(["warn", plural(pp.length, "operación abierta", "operaciones abiertas") + ": " + pp.map(function (o) { return (o.codigo || "") + " (" + (porDepositar(o) ? "por depositar" : "esperando pago") + ")"; }).join(", ") + "."]);
    if (verContacto()) {
      var cel = String(p.celular || "").replace(/\D/g, ""), mail = String(p.email || "").toLowerCase();
      datos.clientes.forEach(function (o) {
        if (o.id === c.id) return;
        var oc = String(o.perfil.celular || "").replace(/\D/g, ""), om = String(o.perfil.email || "").toLowerCase();
        if ((cel && oc === cel) || (mail && om === mail)) avisos.push(["err", "Posible duplicado: " + nombre(o) + " (" + (o.perfil.documento || "sin DNI") + ") usa el mismo " + (cel && oc === cel ? "celular" : "correo") + "."]);
      });
    }
    var linea = [];
    if (hay.historial) datos.historial.filter(function (x) { return x.cliente_id === c.id; }).forEach(function (x) { linea.push([x.creado_en, (x.actor_email || (x.actor_rol === "cliente" ? "El cliente" : "Sistema")) + " " + textoAccion(x) + detalleAccion(x), false]); });
    linea.push([p.creado_en, "Se registró", true]);
    c.docs.forEach(function (d) { linea.push([d.creado_en, "Subió su DNI y selfie", true]); });
    c.tarjetas.forEach(function (t) { linea.push([t.creado_en, "Registró la tarjeta " + (t.banco || "") + " ····" + (t.ultimos4 || ""), true]); });
    c.ops.forEach(function (o) {
      linea.push([o.creado_en, "Pidió la operación " + (o.codigo || "") + " por " + dinero(o.monto), true]);
      if (o.pago_recibido_en && !(esAdmin() && hay.historial)) linea.push([o.pago_recibido_en, "Pago confirmado de la operación " + (o.codigo || ""), false]);
      if (o.completada_en && !(esAdmin() && hay.historial)) linea.push([o.completada_en, "Operación " + (o.codigo || "") + " depositada" + (o.deposito_ref ? " (N° " + o.deposito_ref + ")" : ""), false]);
    });
    linea.sort(function (a, b) { return new Date(b[0]) - new Date(a[0]); });
    var fotosId = idn ? [["DNI — frente", idn.dni_frontal, idn.tiene_dni_frontal], ["DNI — reverso", idn.dni_posterior, idn.tiene_dni_posterior], ["Selfie con DNI", idn.selfie, idn.tiene_selfie]] : [];

    cont.innerHTML =
      '<button class="ad-boton-sec ad-volver" id="adVolver">‹ Volver a clientes</button>' +
      '<section class="ad-card"><div class="ad-360-cab">' + avatarHTML(nombre(c), null, "grande") +
        '<div class="quien"><h2>' + esc(nombre(c)) + '</h2><p class="ad-meta">' + esc((p.tipo_doc || "DNI") + " " + (p.documento || "")) + " · " + esc(p.celular || "sin celular") + " · " + esc(p.email || "sin correo") + "</p>" +
          '<div class="chips">' + chip(estadoIdentidad(c)) +
            '<span class="ad-chip">' + plural(c.tarjetas.filter(function (t) { return t.estado === "verificada"; }).length, "tarjeta verificada", "tarjetas verificadas") + "</span>" +
            '<span class="ad-chip">' + plural(c.cuentas.filter(function (a) { return !a.archivada; }).length, "cuenta", "cuentas") + "</span>" +
            (c.nivel && c.nivel !== "basico" ? '<span class="ad-nivel ' + c.nivel + '">Cliente ' + NIVEL[c.nivel] + "</span>" : "") +
            (c.recomendadoPor ? '<span class="ad-chip">Recomendado por ' + esc(nombre(c.recomendadoPor)) + "</span>" : "") +
            (c.referidos && c.referidos.length ? '<span class="ad-chip">Recomendó a ' + plural(c.referidos.length, "persona", "personas") + "</span>" : "") +
            '<span class="ad-chip">Cliente desde ' + esc(fecha(p.creado_en)) + '</span><span class="ad-chip">Activo ' + esc(hace(c.ultima)) + "</span></div></div>" +
        '<div class="ad-360-acciones">' + atencionHTML(c, true) +
          (verContacto() ? '<button class="btn btn-outline-dark btn-sm ad-wa" id="adWaFicha">' + ICO.wa + " WhatsApp</button>" : "") + "</div></div>" +
        '<div class="ad-360-kpis"><div><span>Efectivizado</span><b>' + dinero(sumar(comp, "monto")) + "</b></div><div><span>Comisión generada</span><b>" + dinero(sumar(comp, "comision")) + "</b></div>" +
          "<div><span>Operaciones</span><b>" + comp.length + " de " + c.ops.length + "</b></div><div><span>Ticket promedio</span><b>" + dinero(comp.length ? sumar(comp, "monto") / comp.length : 0) + "</b></div>" +
          "<div><span>Última operación</span><b>" + esc(ultimaOp ? fecha(ultimaOp.creado_en) : "—") + "</b></div></div></section>" +
      (function () {
        var sp = siguientePaso(c);
        return '<section class="ad-card ad-progreso"><div class="ad-card-tit"><div><h3>Progreso del cliente</h3><p>Los mismos 4 pasos que ve en su panel</p></div>' + turnoHTML(sp.turno) + "</div>" +
          '<ol class="ad-pasos">' + pasosCliente(c).map(function (x, i) { return '<li class="' + x.e + '"><span class="n">' + (x.e === "ok" ? "✓" : i + 1) + "</span><div><b>" + esc(x.n) + "</b><small>" + esc(x.t) + "</small></div></li>"; }).join("") + "</ol>" +
          (sp.turno !== "listo" ? '<div class="ad-siguiente"><span><b>Siguiente paso:</b> ' + esc(sp.texto) + "</span>" +
            (sp.turno === "equipo" ? '<button class="btn btn-primary btn-sm" id="adSigPaso">' + esc(sp.boton) + "</button>" : (verContacto() && p.celular ? '<button class="btn btn-outline-dark btn-sm ad-wa" id="adSigPaso">' + ICO.wa + " Recordar por WhatsApp</button>" : "")) + "</div>" : "") +
          "</section>";
      })() +
      '<div class="ad-360">' +
        "<div>" +
          '<section class="ad-card"><div class="ad-card-tit"><div><h3>Identidad y documentos</h3><p>DNI, selfie y tarjetas registradas</p></div></div>' +
            (idn ? '<p class="ad-detalle" style="margin-top:0">' + chip(idn.estado) + " Enviado el " + esc(fechaHora(idn.creado_en)) + (idn.revisado_en ? " · revisado el " + esc(fechaHora(idn.revisado_en)) : "") + "</p>" +
                (!verFotos() ? '<ul class="ad-recibidos">' + fotosId.map(function (x) { return '<li class="' + (x[2] ? "si" : "no") + '">' + (x[2] ? "✓ " : "✗ ") + esc(x[0]) + "</li>"; }).join("") + "</ul>"
                              : fotosHTML(fotosId.filter(function (x) { return x[1]; })))
                 : '<p class="ad-sub">Todavía no subió su DNI ni su selfie.</p>') +
            '<p class="ad-bloque-tit">Tarjetas</p>' +
            (c.tarjetas.length ? c.tarjetas.map(function (t) {
              var fs = [["Frente o estado de cuenta", t.foto_frontal], ["Reverso", t.foto_posterior]].filter(function (x) { return x[1]; });
              return '<div class="ad-sub-bloque"><p class="ad-detalle" style="margin:0"><b>' + esc(t.banco || "") + "</b> " + esc(t.marca || "") + " ····" + esc(t.ultimos4 || "") + " · Titular: " + esc(t.titular || "—") + (t.principal ? " · principal" : "") + " " + chip(t.estado) + (t.archivada ? ' <span class="ad-chip">Eliminada por el cliente</span>' : "") + "</p>" +
                (verFotos() && fs.length ? fotosHTML(fs) : "") + "</div>";
            }).join("") : '<p class="ad-sub">Todavía no registró ninguna tarjeta.</p>') +
            '<p class="ad-bloque-tit">Cuentas donde recibe el dinero</p>' +
            (c.cuentas.length ? c.cuentas.map(function (a) { return '<dl class="ad-filas ad-sub-bloque">' + fila("Banco", (a.banco || "") + (a.archivada ? " · eliminada por el cliente" : "")) + fila("Número", a.numero) + fila("Tipo", (a.tipo || "") + " · " + (a.moneda || "")) + (puede("ver_cuentas") ? fila("CCI", a.cci) : "") + fila("Titular", a.titular) + "</dl>"; }).join("")
                              : '<p class="ad-sub">Todavía no registró ninguna cuenta.</p>') +
          "</section>" +
          '<section class="ad-card"><div class="ad-card-tit"><div><h3>Operaciones</h3><p>' + plural(c.ops.length, "operación", "operaciones") + " · toca una para ver el detalle</p></div></div>" +
            (c.ops.length ? '<div class="ad-tabla-wrap plano"><table class="ad-tabla cards"><thead><tr><th>Código</th><th class="dinero">Monto</th><th class="dinero">Recibe</th><th>Estado</th><th>Fecha</th></tr></thead><tbody>' +
              c.ops.map(function (o, i) {
                return '<tr class="fila-link" tabindex="0" data-k="' + i + '"><td data-label="Código"><b>' + esc(o.codigo || "") + '</b></td><td class="dinero" data-label="Monto">' + dinero(o.monto) + '</td><td class="dinero" data-label="Recibe"><b>' + dinero(o.neto) + '</b></td><td data-label="Estado">' + chip(o.estado) + '</td><td class="fecha" data-label="Fecha">' + esc(fecha(o.creado_en)) + "</td></tr>";
              }).join("") + "</tbody></table></div>" : '<p class="ad-sub">Todavía no hizo ninguna operación.</p>') +
          "</section>" +
        "</div><div>" +
          (avisos.length ? '<section class="ad-card"><div class="ad-card-tit"><div><h3>Alertas</h3></div></div><ul class="ad-avisos">' + avisos.map(function (a) { return '<li class="' + a[0] + '">' + esc(a[1]) + "</li>"; }).join("") + "</ul></section>" : "") +
          '<section class="ad-card"><div class="ad-card-tit"><div><h3>Notas internas</h3><p>' + (puede("notas") ? "Las ve todo el equipo. No se editan ni se borran." : "Escritas por el equipo") + "</p></div></div>" +
            (!hay.notas ? '<p class="ad-sub">Las notas se activan al ejecutar supabase-equipo-consulta.sql en Supabase.</p>'
              : (puede("notas") ? '<div class="ad-nota-form"><label for="adNota" class="sr-only">Nueva nota</label><textarea id="adNota" rows="2" maxlength="2000" placeholder="Ej. Llamó hoy: prefiere que lo contacten por la tarde."></textarea><button class="btn btn-primary btn-sm" id="adGuardarNota">Guardar nota</button></div>' : "") +
                (c.notas.length ? '<ul class="ad-notas">' + c.notas.map(function (n) { return "<li><p>" + esc(n.texto) + '</p><span class="ad-sub">' + esc(n.autor_email || "Equipo") + " · " + esc(fechaHora(n.creado_en)) + "</span></li>"; }).join("") + "</ul>" : '<p class="ad-sub" style="margin-top:10px">Sin notas todavía.</p>')) +
          "</section>" +
          '<section class="ad-card"><div class="ad-card-tit"><div><h3>Línea de tiempo</h3><p>Todo lo que pasó con este cliente</p></div></div><ul class="ad-linea">' +
            linea.slice(0, 30).map(function (x) { return '<li class="' + (x[2] ? "gris" : "") + '">' + esc(x[1]) + "<time>" + esc(fechaHora(x[0])) + "</time></li>"; }).join("") + "</ul></section>" +
          (esAdmin() ? '<section class="ad-card ad-peligro"><div class="ad-card-tit"><div><h3>Eliminar cliente</h3><p>Borra su cuenta, sus datos y sus fotos para siempre. No se puede deshacer.</p></div></div>' +
            '<button class="btn btn-sm ad-btn-peligro" id="adEliminarCli">' + ICO_PAPELERA + " Eliminar cliente</button></section>" : "") +
        "</div></div>";

    if (verFotos()) pintarFotos(cont);
    $("adVolver").addEventListener("click", function () { irA("clientes"); });
    if ($("adWaFicha")) $("adWaFicha").addEventListener("click", function () { waCliente(p, c, siguientePaso(c).plantilla); });
    if ($("adSigPaso")) $("adSigPaso").addEventListener("click", function () {
      var sp = siguientePaso(c);
      if (sp.turno === "cliente") return waCliente(p, c, sp.plantilla);
      if (sp.op) return abrirOperacion(sp.op);
      pend.paso = sp.accion; irA("pendientes");
    });
    enlazarAtencion(cont);
    if ($("adEliminarCli")) $("adEliminarCli").addEventListener("click", function () { pedirEliminarCliente(c); });
    filasClicables(cont, function (k) { abrirOperacion(c.ops[+k]); });
    if ($("adGuardarNota")) $("adGuardarNota").addEventListener("click", function () {
      var t = $("adNota").value.trim();
      if (!t) { IC.toast("Escribe la nota primero.", "err"); $("adNota").focus(); return; }
      guardarNota(c, t, this);
    });
  }

  /* ---------- Operaciones (lista de trabajo) ---------- */
  function vistaOps(cont) {
    var enR = datos.ops.filter(function (o) { return enRango(o.creado_en, ops.rango); });
    var q = ops.q.trim().toLowerCase();
    var lista = enR.filter(function (o) {
      if (ops.filtro === "pend_pago" && !porCobrar(o)) return false;
      if (ops.filtro === "activa" && !porDepositar(o)) return false;
      if (ops.filtro === "completada" && !completada(o)) return false;
      if (ops.filtro === "cancelada" && !cancelada(o)) return false;
      if (!q) return true;
      return ((o.codigo || "") + " " + (o.nombre || "") + " " + (o.documento || "") + " " + (o.banco_tarjeta || "") + " " + (o.ultimos4 || "")).toLowerCase().indexOf(q) >= 0;
    });
    var f = { fecha: function (a, b) { return new Date(a.creado_en) - new Date(b.creado_en); }, monto: function (a, b) { return Number(a.monto) - Number(b.monto); }, codigo: function (a, b) { return String(a.codigo).localeCompare(String(b.codigo)); } }[ops.orden];
    lista.sort(function (a, b) { return f(a, b) * ops.dir; });
    var vis = pagina(lista, ops);
    var filtros = [["todas", "Todas", enR.length], ["pend_pago", "Esperando pago", enR.filter(porCobrar).length], ["activa", "Por depositar", enR.filter(porDepositar).length], ["completada", "Depositadas", enR.filter(completada).length], ["cancelada", "Canceladas", enR.filter(cancelada).length]];
    cont.innerHTML =
      '<div class="ad-barra"><div class="ad-buscador">' + ICO.buscar + '<input id="adBuscarOps" type="search" aria-label="Buscar operaciones" placeholder="Buscar por código, cliente, DNI o tarjeta" value="' + esc(ops.q) + '"></div>' +
        '<div class="ad-filtros">' + filtros.map(function (x) { return '<button class="ad-filtro' + (ops.filtro === x[0] ? " on" : "") + '" data-fo="' + x[0] + '">' + x[1] + '<span class="n">' + x[2] + "</span></button>"; }).join("") + "</div>" +
        (puede("exportar") ? '<button class="ad-boton-sec ad-excel" id="adExpOps">' + ICO.excel + "<span>Excel</span></button>" : "") +
        (puede("registrar_ops") ? '<button class="btn btn-primary btn-sm ad-btn-wa" id="adNuevaWa">' + ICO.wa + " Registrar por WhatsApp</button>" : "") + "</div>" +
      (lista.length
        ? '<div class="ad-tabla-wrap"><table class="ad-tabla cards"><thead><tr>' + th("Código", "codigo", ops) + th("Cliente") + th("Monto", "monto", ops, "dinero") + th("Comisión", null, null, "dinero") + th("Recibe", null, null, "dinero") + th("Estado") + th("Fecha", "fecha", ops) + (puede("cobrar") || puede("pagar") ? th("") : "") + "</tr></thead><tbody>" +
            vis.map(function (o, i) {
              var cli = o.user_id && datos.porId[o.user_id];
              return '<tr class="fila-link" tabindex="0" data-k="' + i + '"><td data-label="Código"><b>' + esc(o.codigo || "") + "</b>" + (o.canal === "whatsapp" ? '<span class="ad-canal">' + ICO.wa + "WhatsApp</span>" : "") + "</td>" +
                '<td data-label="Cliente">' + esc(o.nombre || "") + (cli && cli.nivel && cli.nivel !== "basico" ? ' <span class="ad-nivel ' + cli.nivel + '">' + NIVEL[cli.nivel] + "</span>" : "") + '<span class="ad-sub">' + esc(o.documento || "") + "</span></td>" +
                '<td class="dinero" data-label="Monto">' + dinero(o.monto) + '</td><td class="dinero" data-label="Comisión">' + dinero(o.comision) + '</td><td class="dinero" data-label="Recibe"><b>' + dinero(o.neto) + "</b></td>" +
                '<td data-label="Estado">' + chip(o.estado) + '</td><td class="fecha" data-label="Fecha">' + esc(fecha(o.creado_en)) + "</td>" +
                (puede("cobrar") || puede("pagar") ? '<td data-label="">' + (porCobrar(o) && puede("cobrar") ? '<button class="btn btn-primary btn-sm" data-pagar="' + i + '">Confirmar pago</button>' : porDepositar(o) && puede("pagar") ? '<button class="btn btn-primary btn-sm" data-pagar="' + i + '">Depositar</button>' : '<span class="ad-sub">Ver ›</span>') + "</td>" : "") + "</tr>";
            }).join("") + "</tbody></table></div>" + paginador(lista.length, ops, "ops", ["operación", "operaciones"])
        : '<div class="ad-vacio"><h3>Sin operaciones</h3><p>Prueba con otro periodo, otro código o quita los filtros.</p></div>');
    enlazarBuscador("adBuscarOps", function (v) { ops.q = v; ops.pag = 1; });
    cont.querySelectorAll("[data-fo]").forEach(function (b) { b.addEventListener("click", function () { ops.filtro = b.dataset.fo; ops.pag = 1; render(); }); });
    if ($("adExpOps")) $("adExpOps").addEventListener("click", function () { descargarCSV("operaciones-" + sufijoRango(ops.rango), filasOperaciones(lista)); });
    if ($("adNuevaWa")) $("adNuevaWa").addEventListener("click", formOperacionWa);
    enlazarOrden(cont, ops); enlazarPaginador(cont, "ops", ops);
    filasClicables(cont, function (k) { abrirOperacion(vis[+k]); });
    cont.querySelectorAll("[data-pagar]").forEach(function (b) { b.addEventListener("click", function () { abrirOperacion(vis[+b.dataset.pagar]); }); });
  }

  /* ---------- Reportes: indicadores, evolución, desgloses y descargas ---------- */
  function vistaReportes(cont) {
    var l = limitesEfectivos(rep.rango), g = granularidad(rep.agrupar, l[0], l[1]), conAnt = rep.rango.clave !== "todo";
    var la = [new Date(l[0].getTime() - (l[1] - l[0])), l[0]];
    var enR = datos.ops.filter(function (o) { return enLimites(o.creado_en, l); });
    var enA = conAnt ? datos.ops.filter(function (o) { return enLimites(o.creado_en, la); }) : [];
    var todosCubos = agrupar(enR, g.gran, l[0], l[1]), cubos = todosCubos.filter(function (c) { return c.n; });
    var comp = enR.filter(completada), cc = enR.filter(cancelada), pp = enR.filter(pendiente), compA = enA.filter(completada);
    var nuevos = datos.clientes.filter(function (c) { return enLimites(c.perfil.creado_en, l); });
    var nomG = { dia: "día", semana: "semana", mes: "mes" }[g.gran];
    var conv = enR.length ? Math.round((comp.length / enR.length) * 100) : 0, convA = enA.length ? Math.round((compA.length / enA.length) * 100) : 0;
    var ticket = comp.length ? sumar(comp, "monto") / comp.length : 0, ticketA = compA.length ? sumar(compA, "monto") / compA.length : 0;
    var vs = conAnt ? " vs. periodo anterior" : " desde el inicio";
    function d(a, b) { return conAnt ? delta(a, b) : ""; }

    /* desgloses */
    function porCampo(lista, campo, vacio) {
      var m = {};
      lista.forEach(function (o) { var k = o[campo] || vacio; m[k] = m[k] || { nombre: k, v: 0, n: 0 }; m[k].v += Number(o.monto || 0); m[k].n++; });
      return Object.keys(m).map(function (k) { return m[k]; }).sort(function (a, b) { return b.v - a.v; });
    }
    var bancos = porCampo(comp, "banco_tarjeta", "Sin banco").slice(0, 6);
    var tipos = porCampo(comp.map(function (o) { return { monto: o.monto, t: o.tipo === "autopago" ? "Autopago de tarjeta" : "Efectivización" }; }), "t", "Efectivización");
    var destino = porCampo(comp, "banco_cuenta", "Sin banco").slice(0, 6);
    function lista(items) {
      return items.length ? barrasH(items.map(function (x) { return { nombre: x.nombre, v: x.v, texto: dinero(x.v), extra: plural(x.n, "op.", "ops.") }; }))
                          : '<div class="ad-grafico-vacio" style="min-height:120px">Sin operaciones completadas en este periodo.</div>';
    }

    cont.innerHTML =
      '<div class="ad-kpis ad-kpis-6">' +
        kpi(ICO.doc, "Solicitudes", String(enR.length), d(enR.length, enA.length) + esc(vs)) +
        kpi(ICO.check, "Tasa de conversión", conv + "%", d(conv, convA) + esc(plural(comp.length, "completada", "completadas"))) +
        kpi(ICO.soles, "Efectivizado", dinero(sumar(comp, "monto")), d(sumar(comp, "monto"), sumar(compA, "monto")) + esc(vs)) +
        kpi(ICO.estrella, "Comisión", dinero(sumar(comp, "comision")), d(sumar(comp, "comision"), sumar(compA, "comision")) + esc(vs), "oscuro") +
        kpi(ICO.deposito, "Depositado a clientes", dinero(sumar(comp, "neto")), esc(plural(pp.length, "por pagar", "por pagar") + " · " + dinero(sumar(pp, "neto")))) +
        kpi(ICO.persona, "Ticket promedio", dinero(ticket), d(ticket, ticketA) + esc(plural(nuevos.length, "cliente nuevo", "clientes nuevos"))) +
      "</div>" +
      '<div class="ad-grid ad-g-2-1 ad-espacio-abajo">' +
        '<section class="ad-card"><div class="ad-card-tit"><div><h3>Evolución por ' + nomG + "</h3><p>" + esc(nombreRango(rep.rango)) + " · operaciones completadas</p></div>" +
          '<div class="der">' + seg("adRepMet", [["monto", "Monto"], ["comision", "Comisión"], ["ops", "Operaciones"]], rep.metrica) +
            seg("adRepGran", [["dia", "Días"], ["semana", "Semanas"], ["mes", "Meses"]], g.gran) + "</div></div>" +
          '<div class="ad-grafico" id="adGrafRep"></div>' + (g.nota ? '<p class="ad-nota-graf">' + esc(g.nota) + "</p>" : "") + "</section>" +
        '<section class="ad-card"><div class="ad-card-tit"><div><h3>Estado de las solicitudes</h3><p>Del periodo elegido</p></div></div>' +
          dona([{ nombre: "Completadas", n: comp.length, color: "#22c55e" }, { nombre: "Por pagar", n: pp.length, color: "#f59e0b" }, { nombre: "Canceladas", n: cc.length, color: "#ef4444" }]) + "</section>" +
      "</div>" +
      '<div class="ad-grid ad-g-3 ad-espacio-abajo">' +
        '<section class="ad-card"><div class="ad-card-tit"><div><h3>Por banco de la tarjeta</h3><p>Monto efectivizado</p></div></div>' + lista(bancos) + "</section>" +
        '<section class="ad-card"><div class="ad-card-tit"><div><h3>Por banco de destino</h3><p>Dónde recibieron el dinero</p></div></div>' + lista(destino) + "</section>" +
        '<section class="ad-card"><div class="ad-card-tit"><div><h3>Por tipo de operación</h3><p>Efectivización o autopago</p></div></div>' + lista(tipos) + "</section>" +
      "</div>" +
      '<section class="ad-card ad-espacio-abajo"><div class="ad-card-tit"><div><h3>Detalle por ' + nomG + "</h3><p>" + esc(nombreRango(rep.rango)) + " · por fecha de la solicitud</p></div>" +
          (puede("exportar") ? '<div class="der"><button class="ad-boton-sec ad-excel" id="adExpResumen">' + ICO.excel + "<span>Descargar tabla</span></button></div>" : "") + "</div>" +
        '<div class="ad-tabla-wrap plano"><table class="ad-tabla cards ad-tabla-rep"><thead><tr><th>Periodo</th><th class="centro">Solicitudes</th><th class="centro">Completadas</th><th class="centro">Conversión</th><th class="centro">Por pagar</th><th class="centro">Canceladas</th><th class="dinero">Efectivizado</th><th class="dinero">Comisión</th><th class="dinero">Depositado</th></tr></thead><tbody>' +
          cubos.slice().reverse().map(function (c) {
            return '<tr><td data-label="Periodo"><b>' + esc(etiquetaCubo(c, g.gran, true)) + '</b></td><td class="centro" data-label="Solicitudes">' + c.n + '</td><td class="centro" data-label="Completadas">' + c.comp +
              '</td><td class="centro" data-label="Conversión">' + (c.n ? Math.round((c.comp / c.n) * 100) : 0) + '%</td><td class="centro" data-label="Por pagar">' + c.pend + '</td><td class="centro" data-label="Canceladas">' + c.canc +
              '</td><td class="dinero" data-label="Efectivizado"><b>' + dinero(c.monto) + '</b></td><td class="dinero" data-label="Comisión">' + dinero(c.comision) + '</td><td class="dinero" data-label="Depositado">' + dinero(c.neto) + "</td></tr>";
          }).join("") +
        '</tbody><tfoot><tr><td data-label="">Total del periodo</td><td class="centro" data-label="Solicitudes">' + enR.length + '</td><td class="centro" data-label="Completadas">' + comp.length +
          '</td><td class="centro" data-label="Conversión">' + conv + '%</td><td class="centro" data-label="Por pagar">' + pp.length + '</td><td class="centro" data-label="Canceladas">' + cc.length +
          '</td><td class="dinero" data-label="Efectivizado">' + dinero(sumar(comp, "monto")) + '</td><td class="dinero" data-label="Comisión">' + dinero(sumar(comp, "comision")) + '</td><td class="dinero" data-label="Depositado">' + dinero(sumar(comp, "neto")) + "</td></tr></tfoot></table></div>" +
        (enR.length ? "" : '<p class="ad-sub" style="margin-top:12px">No hay operaciones en este periodo.</p>') + "</section>" +
      '<section class="ad-card"><div class="ad-card-tit"><div><h3>Descargas para Excel</h3><p>Del periodo elegido: ' + esc(nombreRango(rep.rango)) + "</p></div></div>" +
        (puede("exportar")
          ? '<div class="ad-descargas">' +
              '<button class="ad-descarga" id="adExpRepOps">' + ICO.excel + "<span><b>Operaciones (" + enR.length + ")</b><small>Código, cliente, tarjeta, cuenta, montos y estado</small></span></button>" +
              '<button class="ad-descarga" id="adExpRepCli">' + ICO.excel + "<span><b>Clientes nuevos (" + nuevos.length + ")</b><small>Datos, identidad, tarjetas y cuentas</small></span></button>" +
              '<button class="ad-descarga" id="adExpRepRes">' + ICO.excel + "<span><b>Resumen por " + nomG + "</b><small>La tabla de arriba, lista para Excel</small></span></button>" +
            "</div>"
          : '<p class="ad-sub">Tu puesto no descarga datos.</p>') + "</section>";

    graficos = [["adGrafRep", todosCubos, g.gran, rep.metrica]];
    dibujarGrafico("adGrafRep", todosCubos, g.gran, rep.metrica);
    enlazarSeg("adRepMet", function (v) { rep.metrica = v; render(); });
    enlazarSeg("adRepGran", function (v) { rep.agrupar = v; render(); });
    var suf = sufijoRango(rep.rango);
    function bajarResumen() {
      descargarCSV("resumen-por-" + g.gran + "-" + suf, cubos.map(function (c) {
        return { "Periodo": etiquetaCubo(c, g.gran, true), "Desde": isoLocal(c.desde), "Hasta": isoLocal(sumarDias(c.hasta, -1)), "Solicitudes": c.n, "Completadas": c.comp,
                 "Conversion %": c.n ? Math.round((c.comp / c.n) * 100) : 0, "Por pagar": c.pend, "Canceladas": c.canc,
                 "Efectivizado": Math.round(c.monto * 100) / 100, "Comision": Math.round(c.comision * 100) / 100, "Depositado a clientes": Math.round(c.neto * 100) / 100 };
      }));
    }
    if ($("adExpResumen")) $("adExpResumen").addEventListener("click", bajarResumen);
    if ($("adExpRepRes")) $("adExpRepRes").addEventListener("click", bajarResumen);
    if ($("adExpRepOps")) $("adExpRepOps").addEventListener("click", function () { descargarCSV("operaciones-" + suf, filasOperaciones(enR)); });
    if ($("adExpRepCli")) $("adExpRepCli").addEventListener("click", function () { descargarCSV("clientes-nuevos-" + suf, filasClientes(nuevos)); });
  }

  /* ---------- Equipo y accesos (solo administrador) ---------- */
  function claveTemporal() {
    var abc = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ", num = "23456789", todo = abc + num, r = new Uint32Array(12), s = "";
    crypto.getRandomValues(r);
    for (var i = 0; i < 10; i++) s += todo[r[i] % todo.length];
    return s + num[r[10] % num.length] + abc[r[11] % abc.length];
  }
  function agregarTrabajador() {
    IC.modal({
      title: "Agregar trabajador",
      html: '<p class="muted">Elige su puesto: cada uno tiene solo los permisos de su función.</p>' +
        '<div class="field mt-8"><label for="eqNombre">Nombre</label><input id="eqNombre" maxlength="80" placeholder="Ej. Lucía Ramos" autocomplete="off"></div>' +
        '<div class="field"><label for="eqPuesto">Puesto de trabajo</label><input id="eqPuesto" maxlength="60" placeholder="Ej. Asesora comercial" autocomplete="off"></div>' +
        elegirRolHTML("eqRol", "consulta") +
        '<div class="field"><label for="eqCorreo">Correo con el que entrará</label><input id="eqCorreo" type="email" maxlength="120" placeholder="lucia@ejemplo.com" autocomplete="off"></div>' +
        '<div class="field"><label for="eqClave">Contraseña temporal</label><div class="ad-clave-gen"><input id="eqClave" maxlength="72" autocomplete="off" spellcheck="false"><button type="button" class="btn btn-outline-dark btn-sm" id="eqGenerar">Generar</button></div></div>' +
        '<p class="muted" style="font-size:.78rem">Al entrar, que la cambie en su menú → «Cambiar contraseña». La foto se agrega después con «Editar».</p><p class="form-error hidden" id="eqErr"></p>',
      actions: [{ label: "Cancelar", cls: "btn-outline-dark" },
        { label: "Crear acceso", cls: "btn-primary", keepOpen: true, onClick: async function (b) {
            var nom = $("eqNombre").value.trim(), pue = $("eqPuesto").value.trim(), correo = $("eqCorreo").value.trim().toLowerCase(), clave = $("eqClave").value, err = $("eqErr");
            var tipo = rolElegido("eqRol");
            function mal(t) { err.textContent = t; err.classList.remove("hidden"); }
            if (nom.length < 2) return mal("Escribe su nombre.");
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(correo)) return mal("Escribe un correo válido.");
            if (!validarClave(clave)) return mal("La contraseña necesita 8 caracteres o más, con letras y al menos un número.");
            b.disabled = true; b.textContent = "Creando...";
            var nueva = true;
            try {
              try { await api("/auth/v1/signup", { method: "POST", sinSesion: true, body: JSON.stringify({ email: correo, password: clave, data: { nombre: nom, equipo: true } }) }); recienCreadas[correo] = clave; }
              catch (e) { if (/already|registered|exists/i.test(e.message)) nueva = recienCreadas[correo] === clave; else throw e; }
              try { await api("/rest/v1/rpc/equipo_agregar", { method: "POST", body: JSON.stringify({ p_email: correo, p_nombre: nom, p_puesto: pue || null, p_rol: tipo }) }); }
              catch (e) {
                /* sin supabase-equipo-soporte.sql todavía: Consulta funciona igual, Soporte no */
                if (!faltaFuncion(e)) throw e;
                if (tipo !== "consulta") throw new Error("Para dar este acceso, primero ejecuta en Supabase supabase-equipo-soporte.sql y supabase-equipo-verificador.sql. Mientras tanto puedes crearlo como Consulta.");
                await api("/rest/v1/rpc/equipo_agregar", { method: "POST", body: JSON.stringify({ p_email: correo, p_nombre: nom, p_puesto: pue || null }) });
              }
              IC.closeModal();
              mostrarCredenciales(nom, correo, nueva ? clave : null);
              await cargarEquipo();
              try { await cargar(); } catch (e) {}
              render();
            } catch (e) {
              b.disabled = false; b.textContent = "Crear acceso";
              mal(faltaFuncion(e) ? "Primero ejecuta supabase-equipo-consulta.sql en Supabase." : (e.message || "No se pudo crear."));
            }
          } }]
    });
    $("eqGenerar").addEventListener("click", function () { $("eqClave").value = claveTemporal(); });
  }
  function mostrarCredenciales(nom, correo, clave) {
    var link = location.origin + "/admin";
    var texto = "Hola " + nom + ", este es tu acceso al panel de Impulsa Crédito:\n" + link + "\nCorreo: " + correo + (clave ? "\nContraseña temporal: " + clave + "\nCámbiala al entrar, en tu menú → Cambiar contraseña." : "");
    IC.modal({
      title: "Acceso creado",
      html: '<div class="ad-credenciales">Panel: <code>' + esc(link) + "</code><br>Correo: <code>" + esc(correo) + "</code><br>" + (clave ? "Contraseña temporal: <code>" + esc(clave) + "</code>" : "Ese correo ya tenía cuenta: entra con su contraseña de siempre.") + "</div>" +
        '<p class="muted mt-8">Envíaselo por un medio privado. Esta contraseña no se vuelve a mostrar.</p>',
      actions: [{ label: "Copiar mensaje", cls: "btn-outline-dark", keepOpen: true, onClick: function () { try { navigator.clipboard.writeText(texto); IC.toast("Copiado. Pégalo en un chat privado con esa persona.", "ok"); } catch (e) { IC.toast("No se pudo copiar.", "err"); } } },
        { label: "Listo", cls: "btn-primary" }]
    });
  }
  /* estado de conexión: [color del punto, texto, detalle] */
  function estadoConexion(t) {
    if (t.estado === "en_linea") return ["verde", "En línea", "Usando el panel ahora"];
    if (t.estado === "ausente") return ["ambar", "Ausente", "Panel abierto, sin uso"];
    return ["rojo", "Desconectado", t.visto_en ? "Visto " + hace(t.visto_en) : t.ultimo_ingreso ? "Último ingreso " + hace(t.ultimo_ingreso) : "Aún no entra"];
  }
  function estadoHTML(e) {
    return '<span class="ad-punto ' + e[0] + '" aria-hidden="true"></span><span class="txt"><b>' + esc(e[1]) + '</b><span class="cuando">' + esc(e[2]) + "</span></span>";
  }
  function accesoHTML(r) { return '<span class="ad-acceso ' + esc(r) + '">' + esc(NOMBRE_ROL[r] || "Consulta") + "</span>"; }
  function resumenEquipo() {
    var l = eq.lista || [], s = plural(l.length, "trabajador con acceso", "trabajadores con acceso");
    if (!eq.conEstado || !l.length) return s;
    var on = l.filter(function (t) { return t.estado === "en_linea"; }).length, aus = l.filter(function (t) { return t.estado === "ausente"; }).length;
    return s + " · " + on + " en línea" + (aus ? " · " + plural(aus, "ausente", "ausentes") : "");
  }
  /* cada 30 s, mientras se ve "Equipo": actualiza solo los puntos */
  function refrescarEquipo() {
    if (vista !== "equipo" || !esAdmin() || document.visibilityState === "hidden") return;
    var firma = function () { return (eq.lista || []).map(function (t) { return t.id + ":" + t.rol; }).join(","); };
    var antes = firma();
    cargarEquipo().then(function () {
      if (vista !== "equipo") return;
      if (firma() !== antes || eq.error) return render();
      eq.lista.forEach(function (t) {
        var celda = document.querySelector('[data-eqestado="' + t.id + '"]');
        if (celda) celda.innerHTML = estadoHTML(estadoConexion(t));
      });
      if ($("eqResumen")) $("eqResumen").textContent = resumenEquipo();
    });
  }
  function vistaEquipo(cont) {
    if (!esAdmin()) { irA("inicio"); return; }
    if (eq.lista === null) { cont.innerHTML = '<div class="ad-vacio"><span class="ad-cargando grande"></span><p>Cargando el equipo...</p></div>'; cargarEquipo().then(render); return; }
    if (!eqReloj) eqReloj = setInterval(refrescarEquipo, 30000);
    var conEstado = eq.conEstado;
    var cuantos = function (r) { return eq.lista.filter(function (t) { return rolDe(t) === r; }).length; };
    var roles = matrizPuestosHTML(cuantos);

    var yoPuesto = perfil.puesto && perfil.puesto.trim().toLowerCase() !== "administrador" ? perfil.puesto : "";
    var filaYo = '<li class="ad-eq-fila">' +
        '<div class="ad-eq-persona">' + avatarHTML(perfil.nombre, perfil.avatar) + '<div class="quien"><b>' + esc(perfil.nombre) + ' <span class="ad-tu">Tú</span></b>' +
          (yoPuesto ? '<span class="puesto">' + esc(yoPuesto) + "</span>" : "") + '<span class="mail">' + esc(perfil.email || "") + "</span></div></div>" +
        '<div class="ad-eq-acceso">' + accesoHTML("admin") + "</div>" +
        (conEstado ? '<div class="ad-eq-estado">' + estadoHTML(["verde", "En línea", "Eres tú"]) + "</div>" : "") +
        '<div class="acc"><button class="btn btn-outline-dark btn-sm" id="eqYo">Editar mi perfil</button></div></li>';
    var filas = eq.lista.map(function (t, i) {
      var e = estadoConexion(t);
      return '<li class="ad-eq-fila">' +
        '<div class="ad-eq-persona">' + avatarHTML(t.nombre || t.email, t.avatar) + '<div class="quien"><b>' + esc(t.nombre || "Sin nombre") + "</b>" +
          (t.puesto ? '<span class="puesto">' + esc(t.puesto) + "</span>" : "") +
          '<span class="mail">' + esc(t.email || "") + " · desde " + esc(fecha(t.desde)) +
            (conEstado ? "" : " · " + (t.ultimo_ingreso ? "último ingreso " + esc(hace(t.ultimo_ingreso)) : "aún no entra")) + "</span></div></div>" +
        '<div class="ad-eq-acceso">' + accesoHTML(rolDe(t)) + "</div>" +
        (conEstado ? '<div class="ad-eq-estado" data-eqestado="' + esc(t.id) + '">' + estadoHTML(e) + "</div>" : "") +
        '<div class="acc"><button class="btn btn-outline-dark btn-sm" data-eqeditar="' + i + '">Editar</button>' +
          '<button class="btn btn-outline-dark btn-sm" data-eqclave="' + i + '" title="Le llega a su correo un enlace para crear una contraseña nueva">Restablecer clave</button>' +
          '<button class="btn btn-outline-dark btn-sm" data-eqquitar="' + i + '">Quitar acceso</button></div></li>';
    }).join("");

    var leyenda = conEstado
      ? '<div class="ad-eq-leyenda"><span><i class="ad-punto verde"></i><b>En línea</b> usando el panel</span>' +
          '<span><i class="ad-punto ambar"></i><b>Ausente</b> panel abierto, pero sin uso hace 5 min o en otra pestaña</span>' +
          '<span><i class="ad-punto rojo"></i><b>Desconectado</b> cerró el panel o perdió la conexión</span>' +
          '<span class="ad-eq-auto">Se actualiza solo cada 30 segundos</span></div>'
      : "";
    var falta2 = !conEstado && eq.lista.length
      ? '<ul class="ad-avisos" style="margin-bottom:14px"><li class="warn"><b>Activa el acceso Soporte y los puntos de conexión (una sola vez):</b><br>' +
          "1. Entra a supabase.com → tu proyecto → <b>SQL Editor</b> → <b>New query</b>.<br>" +
          "2. Pega todo el archivo <b>supabase-equipo-soporte.sql</b> y pulsa <b>Run</b>.<br>" +
          "3. Vuelve aquí y recarga la página (F5).</li></ul>"
      : "";
    var lista = eq.error === "falta_sql"
      ? '<ul class="ad-avisos"><li class="warn"><b>Falta activar el equipo en Supabase (una sola vez):</b><br>' +
          "1. Entra a supabase.com → tu proyecto → <b>SQL Editor</b> → <b>New query</b>.<br>" +
          "2. Pega todo el archivo <b>supabase-equipo-consulta.sql</b> y pulsa <b>Run</b>. Luego haz lo mismo con <b>supabase-equipo-soporte.sql</b>.<br>" +
          "3. Vuelve aquí y recarga la página (F5): aparecerá el botón <b>+ Agregar trabajador</b>.</li></ul>"
      : eq.error ? '<p class="ad-sub">No se pudo cargar el equipo: ' + esc(eq.error) + "</p>"
      : falta2 + '<ul class="ad-equipo' + (conEstado ? "" : " sin-estado") + '">' +
          '<li class="ad-eq-cab" aria-hidden="true"><span>Persona</span><span>Acceso</span>' + (conEstado ? "<span>Conexión</span>" : "") + "<span></span></li>" +
          filaYo + filas + "</ul>" +
          (eq.lista.length ? "" : '<p class="ad-sub" style="margin-top:10px">Todavía no agregaste trabajadores.</p>') + leyenda;
    cont.innerHTML =
      '<section class="ad-card"><div class="ad-card-tit"><div><h3>Equipo</h3><p id="eqResumen">' + esc(resumenEquipo()) + "</p></div>" +
        (eq.error !== "falta_sql" ? '<button class="btn btn-primary btn-sm" id="eqAgregar">+ Agregar trabajador</button>' : "") + "</div>" + lista + "</section>" + roles;
    if ($("eqAgregar")) $("eqAgregar").addEventListener("click", agregarTrabajador);
    if ($("eqYo")) $("eqYo").addEventListener("click", miPerfil);
    cont.querySelectorAll("[data-eqeditar]").forEach(function (b) {
      b.addEventListener("click", function () {
        var t = eq.lista[+b.dataset.eqeditar], aviso = null;
        modalPerfil({ titulo: "Editar a " + (t.nombre || t.email), nombre: t.nombre, puesto: t.puesto, avatar: t.avatar,
          rol: conEstado ? rolDe(t) : null,
          aviso: function () { return aviso || "Perfil guardado."; },
          guardar: async function (nom, pue, foto, nuevoRol) {
            var cuerpo = { p_id: t.id, p_nombre: nom, p_puesto: pue || null, p_avatar: foto };
            if (nuevoRol) cuerpo.p_rol = nuevoRol;
            await api("/rest/v1/rpc/equipo_guardar", { method: "POST", body: JSON.stringify(cuerpo) });
            if (nuevoRol && nuevoRol !== t.rol) aviso = nom + " ahora tiene acceso " + NOMBRE_ROL[nuevoRol] + ". Si está conectado, su panel se actualiza solo en menos de un minuto.";
            await cargarEquipo(); render();
          } });
      });
    });
    cont.querySelectorAll("[data-eqquitar]").forEach(function (b) {
      b.addEventListener("click", function () {
        var t = eq.lista[+b.dataset.eqquitar];
        IC.modal({ title: "Quitar acceso", html: "<p><b>" + esc(t.nombre || t.email) + "</b> ya no podrá entrar al panel. Si está conectado, el panel se le cierra en menos de un minuto. Su cuenta no se borra: puedes volver a darle acceso cuando quieras.</p>",
          actions: [{ label: "Volver", cls: "btn-outline-dark" }, { label: "Quitar acceso", cls: "btn-danger", onClick: function () {
            accion(async function () { await api("/rest/v1/rpc/equipo_quitar", { method: "POST", body: JSON.stringify({ p_id: t.id }) }); IC.toast("Acceso quitado.", "ok"); await cargarEquipo(); await cargar(); render(); });
          } }] });
      });
    });
    cont.querySelectorAll("[data-eqclave]").forEach(function (b) {
      b.addEventListener("click", function () {
        var t = eq.lista[+b.dataset.eqclave];
        accion(async function () {
          await api("/auth/v1/recover?redirect_to=" + encodeURIComponent(location.origin + "/recuperar"), { method: "POST", sinSesion: true, body: JSON.stringify({ email: t.email }) });
          IC.toast("Le enviamos a " + t.email + " un enlace para crear una contraseña nueva.", "ok");
        }, b);
      });
    });
  }

  /* ---------- programa de beneficios (mismas reglas que js/config.js y Supabase) ---------- */
  var NIVEL = { basico: "Cliente", frecuente: "Frecuente", vip: "VIP" };
  function nivelDe(c) {
    var B = CFG.beneficios || {}, ops = c.ops.filter(completada).length;
    var ref = (c.referidos || []).filter(function (r) { return r.ops.some(completada); }).length;
    if (ops >= (B.vipOps || 10) || ref >= (B.vipRef || 3)) return "vip";
    if (ops >= (B.frecOps || 3) || ref >= (B.frecRef || 1)) return "frecuente";
    return "basico";
  }

  /* ---------- operación atendida solo por WhatsApp (cliente sin cuenta en la web) ---------- */
  function formOperacionWa() {
    var PL = CFG.platform || {}, bancos = (PL.banks || []).map(function (b) { return b.name; });
    var min = Number(PL.minAmount || 1), max = Number(PL.maxAmount || 30000), pctBase = Number(PL.commissionPercent || 1);
    function opciones(l) { return l.map(function (b) { return "<option>" + esc(b) + "</option>"; }).join(""); }
    function campo(id, label, control, clase) { return '<div class="field' + (clase ? " " + clase : "") + '"><label for="' + id + '">' + label + "</label>" + control + "</div>"; }
    var bg = IC.modal({
      title: "Registrar operación por WhatsApp",
      html: '<p class="muted" style="margin-bottom:14px">Para clientes que no quieren registrarse en la web. Queda en Operaciones con la etiqueta <b>WhatsApp</b> y en la Auditoría.</p>' +
        '<form id="adFormWa" class="ad-form-wa" novalidate>' +
          '<fieldset><legend>Cliente</legend>' +
            campo("waNombre", "Nombre completo", '<input id="waNombre" maxlength="80" autocomplete="off" placeholder="Como figura en su DNI">') +
            '<div class="ad-form-2">' + campo("waDoc", 'DNI o CE <span class="muted">· opcional</span>', '<input id="waDoc" inputmode="numeric" maxlength="12" autocomplete="off">') +
              campo("waCel", "Celular (WhatsApp)", '<input id="waCel" inputmode="tel" maxlength="9" autocomplete="off" placeholder="9XXXXXXXX">') + "</div>" +
            '<p class="ad-campo-nota hidden" id="waYa"></p>' +
          "</fieldset>" +
          '<fieldset><legend>Operación</legend><div class="ad-form-2">' +
            campo("waTipo", "Tipo", '<select id="waTipo"><option value="efectivizar">Efectivización</option><option value="autopago">Autopago de tarjeta</option></select>') +
            campo("waMonto", "Monto a cobrar (S/)", '<input id="waMonto" type="number" min="' + min + '" max="' + max + '" step="0.01" inputmode="decimal" placeholder="Desde ' + min + '">') +
            campo("waPct", "Comisión (%)", '<input id="waPct" type="number" min="0" max="20" step="0.05" value="' + pctBase + '">') +
            '<div class="ad-calc-wa" id="waCalc" aria-live="polite"></div>' +
          "</div></fieldset>" +
          '<fieldset><legend>Tarjeta y depósito</legend><div class="ad-form-2">' +
            campo("waBancoT", "Banco de la tarjeta", '<select id="waBancoT"><option value="">Elegir…</option>' + opciones(bancos) + "</select>") +
            campo("waUlt4", 'Últimos 4 dígitos <span class="muted">· opcional</span>', '<input id="waUlt4" inputmode="numeric" maxlength="4" autocomplete="off">') +
            campo("waBancoC", "Banco de destino", '<select id="waBancoC"><option value="">Elegir…</option>' + opciones(bancos) + "</select>") +
            campo("waCuenta", "N.° de cuenta o CCI", '<input id="waCuenta" inputmode="numeric" maxlength="24" autocomplete="off">') +
          "</div></fieldset>" +
          (puede("pagar")
            ? '<fieldset><legend>Estado</legend><div class="ad-radios"><label><input type="radio" name="waEstado" value="pend_pago" checked> Por pagar (aún no depositamos)</label>' +
              '<label><input type="radio" name="waEstado" value="completada"> Ya le depositamos</label></div></fieldset>'
            : '<p class="ad-campo-nota">Quedará <b>por pagar</b>: Tesorería o tu supervisor marcan el depósito.</p>') +
          campo("waNota", 'Nota interna <span class="muted">· opcional</span>', '<textarea id="waNota" rows="2" maxlength="500" placeholder="Ej. Pagó con link de pago a las 3:10 p. m."></textarea>') +
          '<p class="form-error hidden" id="waErr" role="alert"></p>' +
        "</form>",
      actions: [{ label: "Cancelar", cls: "btn-outline-dark" }, { label: "Registrar operación", cls: "btn-primary", keepOpen: true, onClick: function (b) { enviar(b); } }]
    });
    bg.querySelector(".modal").classList.add("ad-modal-ancho");
    function v(id) { return ($(id).value || "").trim(); }
    function calc() {
      var m = Number(v("waMonto")) || 0, p = Number(v("waPct")) || 0, com = Math.round(m * p) / 100;
      $("waCalc").innerHTML = m > 0 ? "<span>Comisión</span><b>" + dinero(com) + "</b><span>Recibe el cliente</span><b class=\"verde\">" + dinero(m - com) + "</b>" : '<span class="muted">Escribe el monto para ver cuánto recibe.</span>';
      return { monto: m, pct: p, comision: com };
    }
    /* si el DNI ya es de un cliente registrado, se avisa: la operación se une a su ficha */
    function revisarDni() {
      var d = v("waDoc"), c = d && datos.clientes.filter(function (x) { return x.perfil.documento === d; })[0], n = $("waYa");
      n.classList.toggle("hidden", !c);
      if (c) {
        n.innerHTML = "Este DNI es de <b>" + esc(nombre(c)) + "</b>, cliente registrado: la operación se unirá a su ficha y le llegará un aviso.";
        if (!v("waNombre")) $("waNombre").value = nombre(c);
        if (!v("waCel") && c.perfil.celular && /^\d{9}$/.test(c.perfil.celular)) $("waCel").value = c.perfil.celular;
      }
    }
    ["waMonto", "waPct"].forEach(function (id) { $(id).addEventListener("input", calc); });
    $("waDoc").addEventListener("input", function () { this.value = this.value.replace(/[^0-9A-Za-z]/g, "").slice(0, 12); revisarDni(); });
    $("waCel").addEventListener("input", function () { this.value = this.value.replace(/\D/g, "").slice(0, 9); });
    $("waUlt4").addEventListener("input", function () { this.value = this.value.replace(/\D/g, "").slice(0, 4); });
    $("waCuenta").addEventListener("input", function () { this.value = this.value.replace(/[^0-9-]/g, "").slice(0, 24); });
    calc();
    setTimeout(function () { $("waNombre").focus(); }, 60);

    async function enviar(b) {
      var err = $("waErr"), c = calc();
      function mal(t, id) { err.textContent = t; err.classList.remove("hidden"); if (id) $(id).focus(); }
      err.classList.add("hidden");
      if (v("waNombre").length < 3) return mal("Escribe el nombre completo del cliente.", "waNombre");
      if (!/^9\d{8}$/.test(v("waCel"))) return mal("Escribe un celular de 9 dígitos que empiece con 9.", "waCel");
      if (!(c.monto >= min && c.monto <= max)) return mal("El monto debe ser de " + dinero(min) + " a " + dinero(max) + ".", "waMonto");
      if (!(c.pct >= 0 && c.pct < 20)) return mal("Revisa el porcentaje de comisión.", "waPct");
      if (!v("waBancoT")) return mal("Elige el banco de la tarjeta.", "waBancoT");
      if (v("waUlt4") && !/^\d{4}$/.test(v("waUlt4"))) return mal("Los últimos dígitos de la tarjeta deben ser 4.", "waUlt4");
      if (!v("waBancoC") || v("waCuenta").replace(/\D/g, "").length < 10) return mal("Elige el banco de destino y escribe la cuenta (10 dígitos o más).", "waCuenta");
      var est = document.querySelector('input[name="waEstado"]:checked'), estado = est ? est.value : "pend_pago";
      b.disabled = true; b.textContent = "Registrando...";
      try {
        var r = await api("/rest/v1/rpc/operacion_whatsapp_crear", { method: "POST", body: JSON.stringify({
          p_nombre: v("waNombre"), p_documento: v("waDoc") || null, p_celular: v("waCel"), p_tipo: v("waTipo"),
          p_monto: c.monto, p_comision: c.comision, p_banco_tarjeta: v("waBancoT"), p_ultimos4: v("waUlt4") || null,
          p_banco_cuenta: v("waBancoC"), p_numero_cuenta: v("waCuenta"), p_nota: v("waNota") || null, p_estado: estado }) });
        IC.closeModal();
        IC.toast("Operación " + ((r && r.codigo) || "") + " registrada" + (estado === "completada" ? " como depositada." : ". Queda por pagar."), "ok");
        await cargar(); vista = "ops"; ops.filtro = estado === "completada" ? "completada" : "pend_pago"; ops.pag = 1; render();
      } catch (e) {
        b.disabled = false; b.textContent = "Registrar operación";
        mal(faltaFuncion(e) ? "Falta activar esta función en Supabase (supabase-cliente-beneficios.sql)." : (e.message || "No se pudo registrar. Revisa tu conexión."));
      }
    }
  }

  /* ---------- Matriz de puestos y permisos (solo la ve el administrador) ---------- */
  var FILAS_PERMISOS = [
    ["Ver clientes, operaciones y reportes", null],
    ["Ver fotos del DNI, la selfie y las tarjetas", "ver_fotos"],
    ["Ver celular y correo para contactar", "ver_contacto"],
    ["Ver números de cuenta y CCI completos", "ver_cuentas"],
    ["Aprobar o rechazar identidades y tarjetas", "revisar"],
    ["Confirmar que llegó el pago del cliente", "cobrar"],
    ["Marcar depósitos (con su N° de operación)", "pagar"],
    ["Escribir notas internas", "notas"],
    ["Ver reclamos", "ver_reclamos"],
    ["Marcar reclamos como atendidos", "gestionar_reclamos"],
    ["Registrar operaciones atendidas por WhatsApp", "registrar_ops"],
    ["Ver la auditoría", "auditoria"],
    ["Descargar a Excel", "exportar"],
    ["Manejar al equipo y eliminar clientes", "solo_admin"]
  ];
  function matrizPuestosHTML(cuantos) {
    var cols = ["admin", "supervisor", "verificador", "tesoreria", "soporte", "cumplimiento", "consulta"];
    function tiene(r, x) { return r === "admin" || (x && x !== "solo_admin" && PERMISOS[r].indexOf(x) >= 0) || x === null; }
    return '<section class="ad-card"><div class="ad-card-tit"><div><h3>Puestos y permisos</h3><p>Cada puesto tiene solo lo que su función necesita. Lo controla el servidor, no solo la pantalla.</p></div></div>' +
      '<div class="ad-tabla-wrap plano"><table class="ad-tabla ad-matriz"><thead><tr><th>Permiso</th>' +
        cols.map(function (r) { return '<th class="centro"><span class="ad-acceso ' + r + '">' + esc(NOMBRE_ROL[r]) + '</span><small>' + (r === "admin" ? "Tú" : plural(cuantos(r), "persona", "personas")) + "</small></th>"; }).join("") +
      "</tr></thead><tbody>" +
        FILAS_PERMISOS.map(function (f) {
          return "<tr><td>" + esc(f[0]) + "</td>" + cols.map(function (r) { var si = tiene(r, f[1]); return '<td class="centro"><span class="ad-si-no ' + (si ? "si" : "no") + '" aria-label="' + (si ? "Sí" : "No") + '">' + (si ? "✓" : "–") + "</span></td>"; }).join("") + "</tr>";
        }).join("") +
      "</tbody></table></div>" +
      '<div class="ad-puestos">' + cols.slice(1).map(function (r) { return '<p><b>' + esc(NOMBRE_ROL[r]) + ":</b> " + esc(DESC_ROL[r]) + "</p>"; }).join("") + "</div></section>";
  }

  /* ---------- Auditoría ---------- */
  function textoAccion(h) {
    var d = h.detalle || {};
    if (h.accion === "ingreso_panel") return "entró al panel";
    if (h.accion === "equipo_alta") return "dio acceso de " + (NOMBRE_ROL[d.rol] || d.rol || "equipo") + " a " + (d.nombre || d.email || "una persona");
    if (h.accion === "equipo_baja") return "quitó el acceso a " + (d.nombre || "una persona");
    if (h.accion === "reclamo_atendido") return "marcó como atendido el reclamo " + (d.codigo || "");
    if (h.accion === "operacion_whatsapp") return "registró por WhatsApp la operación " + (d.codigo || "") + (d.nombre ? " de " + d.nombre : "") + (d.monto ? " por " + dinero(d.monto) : "");
    if (h.accion === "reclamo_reabierto") return "reabrió el reclamo " + (d.codigo || "");
    if (h.accion === "cliente_eliminado") return "eliminó al cliente " + (d.nombre || "") + (d.dni_final ? " (DNI ···" + d.dni_final + ")" : "") + (d.operaciones ? " con " + plural(d.operaciones, "operación", "operaciones") : "");
    if (h.accion === "equipo_edicion") {
      if (d.rol && d.rol_antes && d.rol !== d.rol_antes) return "cambió el acceso de " + (d.nombre || "una persona") + " a " + (NOMBRE_ROL[d.rol] || d.rol);
      return "editó el perfil de " + (d.nombre || "una persona");
    }
    if (h.accion === "cambio_estado") {
      var que = { documentos: "la identidad", tarjetas: "la tarjeta", operaciones: "la operación" }[h.tabla] || h.tabla;
      var hizo = { verificado: "aprobó", verificada: "aprobó", rechazado: "rechazó", completada: "marcó como pagada", cancelada: "canceló", en_revision: "devolvió a revisión" }[h.despues] || ("cambió a «" + h.despues + "»");
      return hizo + " " + que;
    }
    return h.accion;
  }
  function detalleAccion(h) {
    var d = h.detalle || {}, partes = [];
    if (d.codigo) partes.push(d.codigo);
    if (d.ultimos4) partes.push((d.banco || "") + " ····" + d.ultimos4);
    if (d.monto != null && h.tabla === "operaciones") partes.push(dinero(d.monto));
    return partes.length ? " · " + partes.join(" · ") : "";
  }
  function vistaAuditoria(cont) {
    if (!puede("auditoria")) { irA("inicio"); return; }
    if (!hay.historial) { cont.innerHTML = '<div class="ad-vacio"><h3>La auditoría aún no está activa</h3><p>Ejecuta <b>supabase-equipo-consulta.sql</b> en Supabase. Desde ese momento cada aprobación, rechazo, depósito, cancelación e ingreso queda registrado.</p></div>'; return; }
    if (eq.lista === null && esAdmin()) { cargarEquipo().then(render); }
    var personas = {};
    personas[perfil.email] = { nombre: perfil.nombre, avatar: perfil.avatar };
    (eq.lista || []).forEach(function (t) { personas[t.email] = { nombre: t.nombre, avatar: t.avatar }; });
    var lista = datos.historial.filter(function (h) {
      if (!enRango(h.creado_en, aud.rango)) return false;
      if (aud.filtro === "cambios") return h.accion === "cambio_estado" || h.accion === "cliente_eliminado";
      if (aud.filtro === "ingresos") return h.accion === "ingreso_panel";
      if (aud.filtro === "equipo") return /^equipo_/.test(h.accion);
      return true;
    });
    var vis = pagina(lista, aud);
    cont.innerHTML =
      '<div class="ad-barra">' + seg("adAudFiltro", [["todo", "Todo"], ["cambios", "Cambios de estado"], ["ingresos", "Ingresos"], ["equipo", "Equipo"]], aud.filtro) +
        '<span class="ad-sub" style="margin-left:auto">Lo registra el servidor. Nadie puede editarlo ni borrarlo.</span></div>' +
      (lista.length
        ? '<div class="ad-tabla-wrap"><table class="ad-tabla cards"><thead><tr><th>Fecha</th><th>Quién</th><th>Qué hizo</th><th>Cliente</th><th>Cambio</th></tr></thead><tbody>' +
            vis.map(function (h) {
              var c = h.cliente_id && datos.porId[h.cliente_id], pz = personas[h.actor_email] || { nombre: h.actor_email || (h.actor_rol === "cliente" ? "Cliente" : "Sistema") };
              return '<tr><td class="fecha" data-label="Fecha">' + esc(fechaHora(h.creado_en)) + '</td><td data-label="Quién"><div class="ad-celda-persona">' + avatarHTML(pz.nombre, pz.avatar, "chico") + "<div><b>" + esc(pz.nombre) + '</b><span class="ad-sub">' + esc(NOMBRE_ROL[h.actor_rol] || h.actor_rol || "") + "</span></div></div></td>" +
                '<td data-label="Qué hizo">' + esc(textoAccion(h) + detalleAccion(h)) + '</td><td data-label="Cliente">' + (c ? esc(nombre(c)) : '<span class="ad-sub">—</span>') + '</td><td data-label="Cambio">' +
                (h.antes && h.despues ? chip(h.antes) + " → " + chip(h.despues) : '<span class="ad-sub">—</span>') + "</td></tr>";
            }).join("") + "</tbody></table></div>" + paginador(lista.length, aud, "aud", ["registro", "registros"])
        : '<div class="ad-vacio"><h3>Sin movimientos en este periodo</h3><p>Prueba con otro periodo o quita el filtro.</p></div>');
    enlazarSeg("adAudFiltro", function (v) { aud.filtro = v; aud.pag = 1; render(); });
    enlazarPaginador(cont, "aud", aud);
  }

  /* ---------- Reclamos (administrador y Verificador) ---------- */
  function sumarHabiles(desde, n) {
    var d = new Date(desde); d.setHours(0, 0, 0, 0);
    var k = 0;
    while (k < n) { d.setDate(d.getDate() + 1); var w = d.getDay(); if (w !== 0 && w !== 6) k++; }
    return d;
  }
  function habilesHasta(fin) {
    var d = new Date(); d.setHours(0, 0, 0, 0);
    var k = 0;
    while (d < fin) { d.setDate(d.getDate() + 1); var w = d.getDay(); if (w !== 0 && w !== 6) k++; }
    return k;
  }
  /* [clase, texto]: ok atendido · info a tiempo · warn 3 días o menos · err vencido */
  function plazoReclamo(r) {
    if (r.atendido_en) return ["ok", "Atendido el " + fecha(r.atendido_en)];
    var vence = sumarHabiles(r.creado_en, 15), hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    if (vence < hoy) return ["err", "Venció el " + fecha(vence)];
    var q = habilesHasta(vence);
    return [q <= 3 ? "warn" : "info", q === 0 ? "Vence hoy" : "Vence en " + plural(q, "día hábil", "días hábiles")];
  }
  function reclamosAbiertos() { return (datos.reclamos || []).filter(function (r) { return !r.atendido_en; }); }
  function vistaReclamos(cont) {
    if (!puede("ver_reclamos")) { irA("inicio"); return; }
    if (!hay.reclamos) { cont.innerHTML = '<div class="ad-vacio"><h3>Los reclamos aún no están en el panel</h3><p>Ejecuta <b>supabase-equipo-verificador.sql</b> en Supabase y recarga la página (F5).</p></div>'; return; }
    var todos = datos.reclamos, abiertos = reclamosAbiertos();
    var lista = todos.filter(function (r) { return recl.filtro === "todos" || (recl.filtro === "pendientes" ? !r.atendido_en : !!r.atendido_en); });
    var vis = pagina(lista, recl);
    cont.innerHTML =
      '<div class="ad-barra">' + seg("adReclFiltro", [["pendientes", "Pendientes (" + abiertos.length + ")"], ["atendidos", "Atendidos (" + (todos.length - abiertos.length) + ")"], ["todos", "Todos (" + todos.length + ")"]], recl.filtro) +
        '<span class="ad-sub" style="margin-left:auto">Plazo legal: 15 días hábiles, ampliable 15 más avisando al consumidor. No descuenta feriados.</span></div>' +
      (lista.length
        ? '<div class="ad-tabla-wrap"><table class="ad-tabla cards"><thead><tr><th>Código</th><th>Fecha</th><th>Tipo</th><th>Consumidor</th><th>Plazo</th></tr></thead><tbody>' +
            vis.map(function (r, i) {
              var pl = plazoReclamo(r);
              return '<tr class="fila-link" tabindex="0" data-k="' + i + '"><td data-label="Código"><b>' + esc(r.codigo || "—") + '</b></td><td class="fecha" data-label="Fecha">' + esc(fecha(r.creado_en)) + '</td><td data-label="Tipo">' + esc(r.tipo || "—") + "</td>" +
                '<td data-label="Consumidor">' + esc(((r.nombres || "") + " " + (r.apellidos || "")).trim() || "—") + '<span class="ad-sub">' + esc(((r.tipo_doc || "") + " " + (r.documento || "")).trim()) + "</span></td>" +
                '<td data-label="Plazo"><span class="ad-plazo ' + pl[0] + '">' + esc(pl[1]) + "</span></td></tr>";
            }).join("") + "</tbody></table></div>" + paginador(lista.length, recl, "recl", ["reclamo", "reclamos"])
        : '<div class="ad-vacio"><div class="ad-vacio-ico">✓</div><h3>' + (recl.filtro === "pendientes" ? "Ningún reclamo pendiente" : "Sin reclamos aquí") + "</h3><p>Los reclamos del Libro de Reclamaciones aparecen en esta pantalla.</p></div>");
    enlazarSeg("adReclFiltro", function (v) { recl.filtro = v; recl.pag = 1; render(); });
    enlazarPaginador(cont, "recl", recl);
    filasClicables(cont, function (k) { abrirReclamo(vis[+k]); });
  }
  function abrirReclamo(r) {
    cerrarDrawer();
    var pl = plazoReclamo(r);
    function fila(k, v) { return "<div><dt>" + esc(k) + "</dt><dd>" + esc(v == null || v === "" ? "—" : String(v)) + "</dd></div>"; }
    var bg = document.createElement("div");
    bg.className = "ad-drawer-bg"; bg.id = "adDrawer";
    bg.innerHTML =
      '<aside class="ad-drawer" role="dialog" aria-modal="true" aria-labelledby="adDrTit">' +
        '<header><div><span class="ad-sub">' + esc(r.tipo || "Reclamo") + '</span><h3 id="adDrTit">' + esc(r.codigo || "") + '</h3><div style="margin-top:8px"><span class="ad-plazo ' + pl[0] + '">' + esc(pl[1]) + "</span></div></div>" +
          '<button class="ad-cerrar" id="adDrCerrar" aria-label="Cerrar">×</button></header>' +
        '<div class="ad-drawer-cuerpo">' +
          '<p class="ad-bloque-tit">Consumidor</p><dl class="ad-filas">' + fila("Nombre", ((r.nombres || "") + " " + (r.apellidos || "")).trim()) + fila("Documento", ((r.tipo_doc || "") + " " + (r.documento || "")).trim()) +
            fila("Teléfono", r.telefono) + fila("Correo", r.email) + fila("Domicilio", r.domicilio) + (r.menor_edad ? fila("Apoderado", r.apoderado) : "") + "</dl>" +
          '<p class="ad-bloque-tit">Bien contratado</p><dl class="ad-filas">' + fila("Tipo", r.bien) + fila("Monto reclamado", r.monto != null ? dinero(r.monto) : "") + fila("Descripción", r.descripcion) + "</dl>" +
          '<p class="ad-bloque-tit">Detalle y pedido</p><div class="ad-texto-largo"><b>Detalle</b><p>' + esc(r.detalle || "—") + "</p><b>Pedido</b><p>" + esc(r.pedido || "—") + "</p></div>" +
          '<p class="ad-bloque-tit">Fechas</p><dl class="ad-filas">' + fila("Registrado", fechaHora(r.creado_en)) + fila("Atendido", r.atendido_en ? fechaHora(r.atendido_en) + (r.atendido_por ? " · " + r.atendido_por : "") : "") + "</dl>" +
        "</div><footer>" +
          (!puede("gestionar_reclamos") ? '<span class="ad-sub">Tu puesto puede ver los reclamos, pero no cambiarlos.</span>' : r.atendido_en ? '<button class="btn btn-outline-dark btn-sm" id="adReclReabrir">Reabrir</button>' : '<button class="btn btn-primary btn-sm" id="adReclOk">Marcar como atendido</button>') +
        "</footer></aside>";
    document.body.appendChild(bg);
    bg.addEventListener("click", function (e) { if (e.target === bg) cerrarDrawer(); });
    $("adDrCerrar").addEventListener("click", cerrarDrawer);
    $("adDrCerrar").focus();
    if ($("adReclOk")) $("adReclOk").addEventListener("click", function () { marcarReclamo(r, true, this); });
    if ($("adReclReabrir")) $("adReclReabrir").addEventListener("click", function () { marcarReclamo(r, false, this); });
  }
  async function marcarReclamo(r, atendido, btn) {
    await accion(async function () {
      await api("/rest/v1/rpc/reclamo_marcar", { method: "POST", body: JSON.stringify({ p_id: r.id, p_atendido: atendido }) });
      IC.toast(atendido ? "Reclamo marcado como atendido." : "Reclamo reabierto.", "ok");
      cerrarDrawer(); await cargar(); render();
    }, btn, "gestionar_reclamos");
  }

  /* ======================= despachador ======================= */
  var TITULOS = {
    inicio: ["Dashboard", "Cómo va el negocio en el periodo elegido"],
    pendientes: ["Bandeja de trabajo", "Verifica, confirma pagos y deposita, en orden"],
    clientes: ["Clientes", "Toda tu cartera, con su estado y lo que ha movido"],
    ficha: ["Ficha 360° del cliente", "Todo sobre una persona en una sola pantalla"],
    ops: ["Operaciones", "Cada efectivización solicitada, para depositar y dar seguimiento"],
    reclamos: ["Reclamos", "Libro de Reclamaciones: responde en máximo 15 días hábiles"],
    reportes: ["Reportes", "Resumen por periodo y descargas para Excel"],
    equipo: ["Equipo y accesos", "Quién entra al panel y qué puede hacer"],
    auditoria: ["Auditoría", "Historial de cambios registrado por el servidor"]
  };
  function render() {
    var cont = $("adView"), n = porHacer(colas());
    graficos = [];
    if (vista !== "equipo" && eqReloj) { clearInterval(eqReloj); eqReloj = null; }
    $("adBadge").textContent = n;
    if ($("adBadgeRecl")) { var nr = reclamosAbiertos().length; $("adBadgeRecl").textContent = nr; $("adBadgeRecl").classList.toggle("hidden", !nr); }
    $("adBadge").style.display = n ? "" : "none";
    document.querySelectorAll(".ad-tab").forEach(function (b) {
      var on = b.dataset.v === vista || (vista === "ficha" && b.dataset.v === "clientes");
      b.classList.toggle("on", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    var t = TITULOS[vista] || TITULOS.inicio;
    $("adTitulo").textContent = t[0];
    $("adSubtitulo").textContent = t[1];
    document.title = t[0] + " — Impulsa Crédito";
    var rango = { inicio: dash.rango, ops: ops.rango, reportes: rep.rango, auditoria: aud.rango }[vista];
    $("adTopFechas").innerHTML = rango ? controlFechas("adFecha", rango) : "";
    if (rango) enlazarFechas("adFecha", rango, function () { ops.pag = 1; aud.pag = 1; if (vista === "inicio") dash.gran = "auto"; if (vista === "reportes") rep.agrupar = "auto"; render(); });
    if (vista === "inicio") return vistaInicio(cont);
    if (vista === "pendientes") return vistaPendientes(cont);
    if (vista === "clientes") return vistaClientes(cont);
    if (vista === "ficha") return vistaFicha(cont);
    if (vista === "reportes") return vistaReportes(cont);
    if (vista === "equipo") return vistaEquipo(cont);
    if (vista === "auditoria") return vistaAuditoria(cont);
    if (vista === "reclamos") return vistaReclamos(cont);
    return vistaOps(cont);
  }

  /* ======================= arranque ======================= */
  function prepararSegunRol() {
    var consulta = esConsulta();
    $("adRolTag").textContent = esAdmin() ? "Administración" : NOMBRE_ROL[rol];
    $("adPillRol").classList.toggle("hidden", !consulta);
    $("adPillRol").textContent = NOMBRE_ROL[rol] || "Equipo";
    document.querySelectorAll(".ad-solo-revisa").forEach(function (x) { x.classList.toggle("hidden", !puede("ver_reclamos")); });
    $("adPillRol").title = esAdmin() ? "" : (NOMBRE_ROL[rol] || "") + ": " + (DESC_ROL[rol] || "");
    document.querySelectorAll(".ad-solo-admin").forEach(function (x) { x.classList.toggle("hidden", !esAdmin()); });
    var bAud = document.querySelector('.ad-tab[data-v="auditoria"]'), gAdm = document.querySelector(".ad-nav-grupo.ad-solo-admin");
    if (bAud) bAud.classList.toggle("hidden", !puede("auditoria"));
    if (gAdm) gAdm.classList.toggle("hidden", !(esAdmin() || puede("auditoria")));
    var cl = CFG.claims || {};
    $("adPie").textContent = "Impulsa Crédito · " + [cl.company, cl.ruc ? "RUC " + cl.ruc : ""].filter(Boolean).join(" · ") + " · Uso interno";
  }
  async function entrarConSesion() {
    rol = await obtenerRol();
    permisos = PERMISOS[rol] || [];
    if (rol && !esAdmin()) { try { var mp = await api("/rest/v1/rpc/mi_permisos", { method: "POST", body: "{}" }); if (Array.isArray(mp)) permisos = mp; } catch (e) {} }
    if (!rol) {
      $("adLoginError").textContent = "Esta cuenta no tiene acceso al panel.";
      $("adLoginError").classList.remove("hidden");
      sesion = null;
      try { localStorage.removeItem(SES); } catch (e) {}
      return false;
    }
    prepararSegunRol();
    $("adLogin").classList.add("hidden");
    $("adPanel").classList.remove("hidden");
    $("adView").innerHTML = '<div class="ad-vacio"><span class="ad-cargando grande"></span><p>Cargando la información...</p></div>';
    api("/rest/v1/rpc/registrar_ingreso", { method: "POST", body: "{}" }).catch(function () {});
    iniciarPresencia();
    await cargarPerfil();
    try { await cargar(); render(); }
    catch (e) {
      $("adView").innerHTML = '<div class="ad-vacio"><h3>No se pudo cargar la información</h3><p>' + esc(e.message || "Revisa tu conexión a internet.") + '</p><button class="btn btn-primary btn-sm" style="margin-top:16px" id="adReintentar">Reintentar</button></div>';
      $("adReintentar").addEventListener("click", function () { location.reload(); });
    }
    return true;
  }
  function rescatar(motivo) {
    try {
      $("adLogin").classList.remove("hidden");
      $("adPanel").classList.add("hidden");
      $("adLoginError").textContent = "Hubo un problema al abrir el panel: " + motivo + ". Vuelve a entrar.";
      $("adLoginError").classList.remove("hidden");
      try { localStorage.removeItem(SES); } catch (e) {}
    } catch (e) {}
  }
  window.addEventListener("error", function (ev) {
    if ($("adPanel") && $("adPanel").classList.contains("hidden")) return;
    rescatar((ev && ev.message) || "error inesperado");
  });

  async function arrancar() {
    if (window.IC && IC.bindPassToggles) IC.bindPassToggles(document);
    document.querySelectorAll(".ad-tab").forEach(function (b) { b.addEventListener("click", function () { irA(b.dataset.v); }); });
    $("adCuenta").addEventListener("click", function () {
      var m = $("adCuentaMenu"), abrir = m.classList.contains("hidden");
      cerrarPops();
      if (abrir) { m.classList.remove("hidden"); $("adCuenta").setAttribute("aria-expanded", "true"); m.querySelector("button").focus(); }
    });
    $("adSalir").addEventListener("click", salir);
    $("adClave").addEventListener("click", function () { cerrarPops(); cambiarClave(); });
    $("adPerfil").addEventListener("click", function () { cerrarPops(); miPerfil(); });
    $("adAbrirMenu").addEventListener("click", function () { $("adPanel").classList.add("menu-abierto"); $("adCerrarMenu").focus(); });
    $("adCerrarMenu").addEventListener("click", cerrarMenu);
    $("adVelo").addEventListener("click", cerrarMenu);
    $("adRefrescar").addEventListener("click", async function () {
      var b = $("adRefrescar");
      b.disabled = true; cacheFotos = {};
      try { await cargar(); if (vista === "equipo" || vista === "auditoria") await cargarEquipo(); render(); IC.toast("Actualizado", "ok"); }
      catch (e) { IC.toast("No se pudo actualizar: " + e.message, "err"); }
      b.disabled = false;
    });
    $("adLoginForm").addEventListener("submit", async function (e) {
      e.preventDefault();
      var b = $("adLoginBtn"), err = $("adLoginError"), correo = $("adEmail").value.trim(), clave = $("adPass").value;
      err.classList.add("hidden");
      if (!correo || !clave) { err.textContent = "Escribe tu correo y tu contraseña."; err.classList.remove("hidden"); return; }
      b.disabled = true; b.textContent = "Verificando...";
      try {
        guardar(await api("/auth/v1/token?grant_type=password", { method: "POST", sinSesion: true, body: JSON.stringify({ email: correo, password: clave }) }));
        $("adPass").value = "";
        await entrarConSesion();
      } catch (ex) {
        err.textContent = /Invalid login/i.test(ex.message) ? "Correo o contraseña incorrectos." : ex.message;
        err.classList.remove("hidden");
      }
      b.disabled = false; b.textContent = "Entrar";
    });
    var g = null;
    try { g = JSON.parse(localStorage.getItem(SES) || "null"); } catch (e) {}
    if (g && g.refresh_token) {
      try {
        guardar(await api("/auth/v1/token?grant_type=refresh_token", { method: "POST", sinSesion: true, body: JSON.stringify({ refresh_token: g.refresh_token }) }));
        await entrarConSesion();
      } catch (e) { try { localStorage.removeItem(SES); } catch (e2) {} }
    }
  }
  function inicio() { arrancar().catch(function (e) { rescatar(e.message || "no se pudo iniciar"); }); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", inicio);
  else inicio();
})();
