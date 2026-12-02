// =====================================================================
// IMPULSA CRÉDITO — Función "whatsapp-bot" (Supabase Edge Function)
// =====================================================================
// Recibe los mensajes de WhatsApp (API de WhatsApp Cloud de Meta) y,
// cuando no hay nadie del equipo, contesta con Claude.
//
// SEGURIDAD
// · Solo acepta avisos firmados por Meta (firma X-Hub-Signature-256).
// · Las claves viven en los "Secrets" de Supabase, nunca en la web.
// · El asistente no tiene acceso a cuentas, operaciones ni fotos: solo
//   conversa con la información pública de impulsacredito.com.
// · Las conversaciones se guardan en wa_conversaciones y wa_mensajes;
//   solo el administrador y Soporte pueden leerlas.
//
// Instalación paso a paso: LEEME.txt (en esta misma carpeta).
// =====================================================================

import Anthropic from "npm:@anthropic-ai/sdk@1.16.0";
import {
  alRecibir, alResponderEquipo, aMensajesClaude, leerRespuesta,
  ESQUEMA_RESPUESTA, INSTRUCCIONES,
  type Autor, type Config, type Conversacion, type Mensaje, type Piezas, type Respuesta,
} from "./bot.ts";

const URL_DB = Deno.env.get("SUPABASE_URL") ?? "";
const LLAVE_DB = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const WA_TOKEN = Deno.env.get("WHATSAPP_TOKEN") ?? "";
const WA_NUMERO_ID = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") ?? "";
const WA_VERIFICACION = Deno.env.get("WHATSAPP_VERIFY_TOKEN") ?? "";
const WA_SECRETO_APP = Deno.env.get("WHATSAPP_APP_SECRET") ?? "";
const GRAPH = Deno.env.get("WHATSAPP_GRAPH_VERSION") ?? "v23.0";
const MODELO = Deno.env.get("BOT_MODELO") ?? "claude-opus-5-5";

const claude = new Anthropic(); // usa el Secret ANTHROPIC_API_KEY

/* ---------- base de datos (Supabase, con la llave de servicio) ---------- */
async function db(ruta: string, init: RequestInit = {}, prefer = "return=representation") {
  const r = await fetch(`${URL_DB}/rest/v1/${ruta}`, {
    ...init,
    headers: { apikey: LLAVE_DB, Authorization: `Bearer ${LLAVE_DB}`, "Content-Type": "application/json", Prefer: prefer },
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`base de datos ${r.status}: ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : null;
}

const piezas: Piezas = {
  ahora: () => new Date(),
  registrar: (t) => console.log("[whatsapp-bot] " + t),

  async leerConfig(): Promise<Config> {
    const f = await db("wa_config?id=eq.1&select=bot_activo,modo,pausa_tras_humano_horas");
    return f?.[0] ?? { bot_activo: true, modo: "fuera_de_horario", pausa_tras_humano_horas: 12 };
  },

  async guardarConversacion(telefono, cambios): Promise<Conversacion> {
    const limpios: Record<string, unknown> = { telefono };
    for (const [k, v] of Object.entries(cambios)) if (v !== undefined && !(k === "nombre" && !v)) limpios[k] = v;
    const f = await db("wa_conversaciones?on_conflict=telefono", { method: "POST", body: JSON.stringify(limpios) },
      "resolution=merge-duplicates,return=representation");
    return f[0];
  },

  async guardarMensaje(waId, telefono, autor: Autor, texto): Promise<boolean> {
    const fila = { wa_id: waId, telefono, autor, texto };
    if (!waId) { await db("wa_mensajes", { method: "POST", body: JSON.stringify(fila) }, "return=minimal"); return true; }
    const f = await db("wa_mensajes?on_conflict=wa_id", { method: "POST", body: JSON.stringify(fila) },
      "resolution=ignore-duplicates,return=representation");
    return Array.isArray(f) && f.length > 0;
  },

  async historial(telefono, max): Promise<Mensaje[]> {
    const f = await db(`wa_mensajes?telefono=eq.${encodeURIComponent(telefono)}&select=autor,texto&order=creado_en.desc&limit=${max}`);
    return (f ?? []).reverse();
  },

  async preguntarAClaude(h: Mensaje[]): Promise<Respuesta | null> {
    const mensajes = aMensajesClaude(h);
    if (!mensajes.length) return null;
    const r = await claude.beta.messages.create({
      model: MODELO,
      max_tokens: 2000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default", // si el modelo se niega, la API reintenta con otro modelo
      output_config: { effort: "low", format: { type: "json_schema", schema: ESQUEMA_RESPUESTA } },
      system: [{ type: "text", text: INSTRUCCIONES, cache_control: { type: "ephemeral" } }],
      messages: mensajes,
    });
    if (r.stop_reason === "refusal" || r.stop_reason === "max_tokens") return null;
    const bloque = r.content.find((b) => b.type === "text");
    return bloque && bloque.type === "text" ? leerRespuesta(bloque.text) : null;
  },

  async enviarWhatsApp(telefono, texto): Promise<string | null> {
    const r = await fetch(`https://graph.facebook.com/${GRAPH}/${WA_NUMERO_ID}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${WA_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to: telefono, type: "text", text: { body: texto, preview_url: false } }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { console.log("[whatsapp-bot] WhatsApp no envió el mensaje: " + JSON.stringify(d).slice(0, 300)); return null; }
    return d?.messages?.[0]?.id ?? null;
  },
};

/* ---------- firma de Meta: prueba que el aviso viene de WhatsApp ---------- */
async function firmaValida(cuerpo: string, firma: string | null): Promise<boolean> {
  if (!WA_SECRETO_APP || !firma?.startsWith("sha256=")) return false;
  const llave = await crypto.subtle.importKey("raw", new TextEncoder().encode(WA_SECRETO_APP), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", llave, new TextEncoder().encode(cuerpo)));
  const esperado = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  const recibido = firma.slice(7);
  if (recibido.length !== esperado.length) return false;
  let dif = 0;
  for (let i = 0; i < esperado.length; i++) dif |= esperado.charCodeAt(i) ^ recibido.charCodeAt(i);
  return dif === 0;
}

/* ---------- reparte cada aviso de Meta ---------- */
// deno-lint-ignore no-explicit-any
async function procesar(aviso: any) {
  for (const entrada of aviso?.entry ?? []) {
    for (const cambio of entrada?.changes ?? []) {
      const v = cambio?.value ?? {};
      if (cambio?.field === "messages") {
        const nombres: Record<string, string> = {};
        for (const c of v.contacts ?? []) if (c?.wa_id) nombres[c.wa_id] = c?.profile?.name ?? "";
        for (const m of v.messages ?? []) {
          try {
            await alRecibir(piezas, { waId: m.id, telefono: m.from, nombre: nombres[m.from] || null, tipo: m.type, texto: m?.text?.body ?? null });
          } catch (e) { console.log("[whatsapp-bot] error con un mensaje: " + (e instanceof Error ? e.message : String(e))); }
        }
      } else if (cambio?.field === "smb_message_echoes") {
        // Mensajes que el equipo escribió desde la app WhatsApp Business (coexistencia)
        for (const m of v.message_echoes ?? []) {
          if (!m?.to) continue;
          try { await alResponderEquipo(piezas, { waId: m.id, telefono: m.to, texto: m?.text?.body ?? "[" + (m.type ?? "mensaje") + "]" }); }
          catch (e) { console.log("[whatsapp-bot] error con un eco: " + (e instanceof Error ? e.message : String(e))); }
        }
      }
    }
  }
}

Deno.serve(async (req) => {
  const url = new URL(req.url);

  // Meta comprueba la dirección una sola vez al configurar el webhook
  if (req.method === "GET") {
    const ok = url.searchParams.get("hub.mode") === "subscribe" && WA_VERIFICACION &&
      url.searchParams.get("hub.verify_token") === WA_VERIFICACION;
    return ok ? new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 }) : new Response("No autorizado", { status: 403 });
  }
  if (req.method !== "POST") return new Response("Método no permitido", { status: 405 });

  const cuerpo = await req.text();
  if (!(await firmaValida(cuerpo, req.headers.get("x-hub-signature-256")))) return new Response("Firma inválida", { status: 401 });

  let aviso: unknown = null;
  try { aviso = JSON.parse(cuerpo); } catch { return new Response("JSON inválido", { status: 400 }); }

  // Contestamos a Meta al instante y procesamos después (si tardamos, Meta reenvía el aviso)
  // deno-lint-ignore no-explicit-any
  const er = (globalThis as any).EdgeRuntime;
  if (er?.waitUntil) er.waitUntil(procesar(aviso));
  else await procesar(aviso);
  return new Response("ok", { status: 200 });
});
