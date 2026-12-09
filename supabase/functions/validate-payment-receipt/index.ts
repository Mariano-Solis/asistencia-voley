import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const BUCKET = "payment-receipts";

function mendozaDateParts() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Mendoza",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  return {
    year: Number(parts.find((p) => p.type === "year")?.value || 0),
    month: Number(parts.find((p) => p.type === "month")?.value || 0),
    day: Number(parts.find((p) => p.type === "day")?.value || 0),
  };
}

function addMonths(period: string, amount = 1) {
  const [year, month] = period.split("-").map(Number);
  const d = new Date(Date.UTC(year, month - 1 + amount, 1, 12));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

function maxEligiblePaymentPeriod(start: string, end: string) {
  const { year, month, day } = mendozaDateParts();
  const current = `${year}-${String(month).padStart(2, "0")}-01`;
  if (current < start) return null;
  const eligible = day >= 25 ? addMonths(current, 1) : current;
  const endMonth = `${end.slice(0, 7)}-01`;
  return eligible > endMonth ? endMonth : eligible;
}

function oldestUnpaidPeriod(payments: Array<{ period_month: string; validation_status: string }>, maxPeriod: string | null, start: string) {
  if (!maxPeriod) return null;
  const byPeriod = new Map(payments.map((row) => [row.period_month, row]));
  for (let period = start; period <= maxPeriod; period = addMonths(period, 1)) {
    const row = byPeriod.get(period);
    if (!row || row.validation_status !== "validated") return period;
  }
  return null;
}
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "application/pdf"]);

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply(405, { error: "Método no permitido." });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const authorization = req.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return reply(401, { error: "Sesión requerida." });

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  try {
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) return reply(401, { error: "Sesión inválida o vencida." });

    const { data: destination, error: destinationError } = await admin.from("payment_destination").select("alias,starts_on,ends_on").eq("id", 1).maybeSingle();
    if (destinationError || !destination?.alias || !destination.starts_on || !destination.ends_on) return reply(503, { error: "El administrador general todavía no configuró el alias de pagos." });

    const payload = await req.json();
    const receiptPath = String(payload?.receipt_path || "");
    const receiptName = String(payload?.receipt_name || "comprobante").slice(0, 180);
    const receiptType = String(payload?.receipt_type || "");
    const periodMonth = String(payload?.period_month || "");
    const requestedPlayerId = String(payload?.player_id || "").trim();

    if (!/^\d{4}-\d{2}-01$/.test(periodMonth)) return reply(400, { error: "Período inválido." });
    if (periodMonth < destination.starts_on || periodMonth > `${destination.ends_on.slice(0, 7)}-01`) return reply(400, { error: "El período está fuera de las fechas de cobro configuradas." });
    const maxEligiblePeriod = maxEligiblePaymentPeriod(destination.starts_on, destination.ends_on);
    if (!maxEligiblePeriod) return reply(400, { error: "El período de cobro todavía no comenzó." });
    if (!ALLOWED_TYPES.has(receiptType)) return reply(400, { error: "Tipo de archivo no permitido." });

    let player: { id: string; user_id: string | null; monthly_fee: number | null; active: boolean } | null = null;

    if (requestedPlayerId) {
      const { data: callerProfile, error: callerError } = await admin
        .from("profiles")
        .select("id,role,active,approval_status")
        .eq("id", userData.user.id)
        .maybeSingle();

      if (
        callerError ||
        !callerProfile ||
        callerProfile.role !== "super_admin" ||
        callerProfile.active !== true ||
        callerProfile.approval_status !== "approved"
      ) {
        return reply(403, { error: "Solo El Super Administrador Puede Adjuntar Comprobantes A Otro Jugador@." });
      }

      const { data: targetPlayer, error: targetError } = await admin
        .from("players")
        .select("id,user_id,monthly_fee,active")
        .eq("id", requestedPlayerId)
        .eq("active", true)
        .maybeSingle();

      if (targetError || !targetPlayer) return reply(404, { error: "No Se Encontró El Jugador@ Seleccionado." });
      player = targetPlayer;
    } else {
      const { data: ownPlayer, error: playerError } = await admin
        .from("players")
        .select("id,user_id,monthly_fee,active")
        .eq("user_id", userData.user.id)
        .eq("active", true)
        .maybeSingle();

      if (playerError || !ownPlayer) return reply(403, { error: "No se encontró un perfil de Jugador@ activo." });
      player = ownPlayer;
    }

    if (!player.monthly_fee) return reply(400, { error: "La cuota mensual todavía no está configurada." });

    const { data: previousPayments, error: previousError } = await admin
      .from("monthly_payments")
      .select("period_month,validation_status")
      .eq("player_id", player.id)
      .order("period_month", { ascending: true });

    if (previousError) return reply(500, { error: "No Se Pudo Verificar El Historial De Pagos." });

    const expectedPeriod = oldestUnpaidPeriod(previousPayments || [], maxEligiblePeriod, destination.starts_on);
    if (!expectedPeriod) return reply(409, { error: "No Tenés Cuotas Habilitadas Pendientes." });
    if (periodMonth !== expectedPeriod) {
      return reply(409, { error: `El Período Correcto A Pagar Es ${expectedPeriod.slice(0, 7)}.` });
    }

    const folder = periodMonth.slice(0, 7);
    if (!receiptPath.startsWith(`${player.id}/${folder}/`)) {
      return reply(403, { error: "El archivo no corresponde a este Jugador@ o período." });
    }

    const { data: existing } = await admin
      .from("monthly_payments")
      .select("id,receipt_path")
      .eq("player_id", player.id)
      .eq("period_month", periodMonth)
      .maybeSingle();

    const now = new Date().toISOString();
    const pendingRow = {
      player_id: player.id,
      period_month: periodMonth,
      amount_due: Number(player.monthly_fee),
      receipt_path: receiptPath,
      receipt_name: receiptName,
      receipt_type: receiptType,
      uploaded_at: now,
      updated_at: now,
      validation_status: "pending_validation",
      validation_reason: "Comprobante cargado. Queda pendiente de revisión manual por el administrador.",
      validation_confidence: null,
      detected_payment_date: null,
      detected_amount: null,
      detected_provider: "Verificación automática",
      validated_at: null,
      destination_verified: false,
      detected_recipient_name: null,
      detected_recipient_alias: null,
      detected_recipient_cvu: null,
    };

    const { data: saved, error: saveError } = await admin
      .from("monthly_payments")
      .upsert(pendingRow, { onConflict: "player_id,period_month" })
      .select("id,receipt_path")
      .single();

    if (saveError || !saved) {
      await admin.storage.from(BUCKET).remove([receiptPath]).catch(() => {});
      return reply(200, { status: "rejected", reason: "No se pudo registrar el comprobante. Intentá nuevamente." });
    }

    if (existing?.receipt_path && existing.receipt_path !== receiptPath) {
      await admin.storage.from(BUCKET).remove([existing.receipt_path]).catch(() => {});
    }

    const finalize = async (status: "validated" | "manual_review" | "rejected", reason: string, extras: Record<string, unknown> = {}) => {
      const finishedAt = new Date().toISOString();
      const update = {
        validation_status: status,
        validation_reason: reason,
        validation_confidence: extras.validation_confidence ?? null,
        detected_payment_date: extras.detected_payment_date ?? null,
        detected_amount: extras.detected_amount ?? null,
        detected_provider: extras.detected_provider ?? (status === "validated" ? "Verificación automática" : "Revisión manual"),
        validated_at: status === "validated" ? finishedAt : null,
        destination_verified: typeof extras.destination_verified === "boolean" ? extras.destination_verified : status === "validated",
        detected_recipient_name: extras.detected_recipient_name ?? null,
        detected_recipient_alias: extras.detected_recipient_alias ?? null,
        detected_recipient_cvu: extras.detected_recipient_cvu ?? null,
        updated_at: finishedAt,
      };

      await admin
        .from("monthly_payments")
        .update(update)
        .eq("id", saved.id)
        .eq("receipt_path", receiptPath)
        .eq("validation_status", "pending_validation");
    };

    // Un alias no acredita titularidad ni permite verificar que el dinero llegó.
    // La aprobación requiere revisión humana del comprobante y de la cuenta receptora.
    await finalize("manual_review", "Comprobante recibido. El administrador debe verificar el alias de destino y la acreditación antes de aprobarlo.", {
      detected_provider: "Revisión manual",
      detected_recipient_alias: null,
      destination_verified: false,
    });

    return reply(200, {
      status: "manual_review",
      reason: "Comprobante cargado. Queda pendiente de revisión manual por el administrador.",
      payment_id: saved.id,
    });
  } catch (error) {
    console.error("Error al registrar comprobante", error);
    return reply(200, {
      status: "rejected",
      reason: "No se pudo registrar el comprobante. Intentá nuevamente.",
    });
  }
});