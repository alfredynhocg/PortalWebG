import * as client from 'openid-client';

/**
 * Keycloak (realm `externo`, cliente `app-postulaciones`) intermedia el login
 * con Ciudadanía Digital. El discovery document se pide una sola vez y se
 * cachea; si el issuer no responde, cada request de auth vuelve a intentarlo.
 */
let configPromise: Promise<client.Configuration> | null = null;

export function getOidcConfig(): Promise<client.Configuration> {
  if (!configPromise) {
    configPromise = client
      .discovery(
        new URL(requireEnv('OIDC_ISSUER')),
        requireEnv('OIDC_CLIENT_ID'),
        requireEnv('OIDC_CLIENT_SECRET'),
      )
      .catch((err) => {
        configPromise = null;
        throw err;
      });
  }
  return configPromise;
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name}`);
  }
  return value;
}

// Prefijo público del portal: '' en local, '/portal' en el servidor (Apache
// reenvía /portal/* a Node SIN quitar el prefijo y Angular se compila con
// --base-href /portal/). Todas las rutas de Express y sus redirecciones lo usan.
export function basePath(): string {
  return (process.env['BASE_PATH'] ?? '').replace(/\/+$/, '');
}

// Ruta interna del portal ('/registro') → URL pública ('/portal/registro').
export function conBase(ruta: string): string {
  return `${basePath()}${ruta.startsWith('/') ? ruta : `/${ruta}`}`;
}

// Función y no constante: el .env se carga en server.ts DESPUÉS de evaluar los imports.
export function oidcScopes(): string {
  return process.env['OIDC_SCOPES'] ?? 'openid profile email';
}

// Alias del Identity Provider de Ciudadanía Digital en el realm (kc_idp_hint):
// Keycloak salta su propia pantalla de login y va directo a Ciudadanía.
export function oidcIdpHint(): string | undefined {
  return process.env['OIDC_IDP_HINT'] || undefined;
}

// true si el JWT todavía no expira (con un margen en segundos).
export function jwtVigente(jwt: string | undefined, margenSeg = 5): boolean {
  if (!jwt) {
    return false;
  }
  try {
    const exp = decodificarJwt(jwt)['exp'];
    return typeof exp === 'number' && exp > Date.now() / 1000 + margenSeg;
  } catch {
    return false;
  }
}

// Lee los claims de un JWT SIN verificar la firma. Solo para uso interno del
// servidor: el token llegó directo del token endpoint por HTTPS. Quien sí debe
// verificar la firma es el backend (Laravel), que recibe el token por un header.
export function decodificarJwt(jwt: string): Record<string, unknown> {
  const payload = jwt.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
}

/**
 * Momento (epoch ms, reloj local) en que hay que dejar de usar el access_token.
 * Se toma el menor entre "ahora + expires_in" y el claim `exp` del token:
 * Laravel valida `exp` con su reloj, así que si el reloj de Keycloak está
 * atrasado respecto al nuestro (en desarrollo.gestora.bo ~2,5 min), el token
 * "vence" antes para Laravel y hay que renovarlo antes; si no, Laravel responde
 * 401 y el portal manda a iniciar sesión cada ~3 min.
 */
export function expiracionAccessToken(accessToken: string, expiresIn: number | undefined): number {
  const porDuracion = Date.now() + (expiresIn ?? 300) * 1000;
  const exp = decodificarJwt(accessToken)['exp'];
  return typeof exp === 'number' ? Math.min(porDuracion, exp * 1000) : porDuracion;
}
