import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY
const OFFICIAL_APP_URL = import.meta.env.VITE_JNN_APP_URL || (typeof window !== 'undefined' ? window.location.origin + '/' : '/');
const getAuthRedirectUrl = () => OFFICIAL_APP_URL;

const edgeBaseUrl = url ? url.replace(/\/$/, '') : ''

async function callAuthEmail(payload) {
  try {
    const response = await fetch(`${edgeBaseUrl}/functions/v1/auth-email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: key,
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(payload),
    })

    const body = await response.json().catch(() => ({}))
    if (!response.ok) {
      return {
        data: null,
        error: {
          message: body?.error || 'No se pudo enviar el correo. Revisá la dirección e intentá nuevamente.',
          status: response.status,
          suggestion: body?.suggestion || null,
        },
      }
    }
    return { data: body, error: null }
  } catch (_) {
    return {
      data: null,
      error: {
        message: 'No pudimos comunicarnos con el servicio de correo. Revisá tu conexión e intentá nuevamente.',
      },
    }
  }
}

const client = url && key
  ? createClient(url, key)
  : null

if (client) {
  const originalSignUp = client.auth.signUp.bind(client.auth)
  const originalResend = client.auth.resend.bind(client.auth)
  const originalResetPasswordForEmail = client.auth.resetPasswordForEmail.bind(client.auth)

  client.auth.signUp = async ({ email, password, options = {} }) => {
    const cleanEmail = String(email || '').trim().toLowerCase()
    const signupData = options?.data || {}
    const signupRole = String(signupData?.role || 'player').trim()
    const signupDni = String(signupData?.dni || '').trim()

    if (signupDni && ['player', 'professor_player_pending'].includes(signupRole)) {
      const duplicateCheck = await client.rpc('player_dni_exists', { p_dni: signupDni })
      if (!duplicateCheck.error && duplicateCheck.data === true) {
        return {
          data: { user: null, session: null },
          error: {
            message: 'Ya existe un Jugador@ registrado con este DNI. No crees una segunda cuenta; pedile al Profe o al Super Administrador que revise la cuenta existente.',
            status: 409,
          },
        }
      }
    }

    if (!import.meta.env.VITE_JNN_AUTH_EMAIL_FUNCTION) {
      return originalSignUp({ email: cleanEmail, password, options: { ...options, emailRedirectTo: options?.emailRedirectTo || getAuthRedirectUrl() } })
    }

    const { data, error } = await callAuthEmail({
      action: 'signup',
      email: cleanEmail,
      password,
      data: signupData,
      redirect_to: options?.emailRedirectTo || getAuthRedirectUrl(),
    })

    if (error) {
      return { data: { user: null, session: null }, error }
    }

    return {
      data: {
        user: data?.user ? { ...data.user, email: cleanEmail } : null,
        session: null,
      },
      error: null,
    }
  }

  client.auth.resend = async ({ type, email, options = {} }) => {
    if (type !== 'signup') return originalResend({ type, email, options })

    if (!import.meta.env.VITE_JNN_AUTH_EMAIL_FUNCTION) {
      return originalResend({ type, email, options: { ...options, emailRedirectTo: options?.emailRedirectTo || getAuthRedirectUrl() } })
    }

    const { data, error } = await callAuthEmail({
      action: 'resend',
      email: String(email || '').trim().toLowerCase(),
      redirect_to: options?.emailRedirectTo || getAuthRedirectUrl(),
    })

    if (error) return { data: null, error }
    if (data?.already_confirmed) {
      return {
        data: null,
        error: { message: 'already confirmed', status: 409 },
      }
    }

    return {
      data: { messageId: data?.email_id || null, alreadyConfirmed: false },
      error: null,
    }
  }

  client.auth.resetPasswordForEmail = async (email, options = {}) => {
    if (!import.meta.env.VITE_JNN_AUTH_EMAIL_FUNCTION) {
      return originalResetPasswordForEmail(email, { ...options, redirectTo: options?.redirectTo || getAuthRedirectUrl() })
    }
    const { data, error } = await callAuthEmail({
      action: 'recovery',
      email: String(email || '').trim().toLowerCase(),
      redirect_to: options?.redirectTo || getAuthRedirectUrl(),
    })

    return error ? { data: null, error } : { data: data || {}, error: null }
  }

  const originalStorageFrom = client.storage.from.bind(client.storage)
  client.storage.from = (bucket) => {
    const bucketApi = originalStorageFrom(bucket)
    const originalGetPublicUrl = bucketApi.getPublicUrl.bind(bucketApi)

    bucketApi.getPublicUrl = (path, options) => {
      if (typeof path === 'string' && /^https?:\/\//i.test(path)) {
        return { data: { publicUrl: path } }
      }
      return originalGetPublicUrl(path, options)
    }

    return bucketApi
  }
}

export const supabase = client
