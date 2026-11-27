import { createVerify } from 'node:crypto';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };

const firebaseProjectId = firebaseConfig.projectId;
const firebaseDatabaseId = firebaseConfig.firestoreDatabaseId;
const certificateUrl =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface FirebaseTokenClaims {
  aud?: unknown;
  auth_time?: unknown;
  email_verified?: unknown;
  exp?: unknown;
  iat?: unknown;
  iss?: unknown;
  sub?: unknown;
}

interface CertificateCache {
  certificates: Record<string, string>;
  expiresAt: number;
}

export class FirebaseTokenError extends Error {}

export class FirebaseServiceError extends Error {}

let certificateCache: CertificateCache | null = null;

async function getFirebaseCertificates(
  forceRefresh = false
): Promise<Record<string, string>> {
  if (
    !forceRefresh &&
    certificateCache &&
    certificateCache.expiresAt > Date.now()
  ) {
    return certificateCache.certificates;
  }

  const response = await fetch(certificateUrl);
  if (!response.ok) {
    throw new FirebaseServiceError(
      `Could not retrieve Firebase signing certificates (${response.status}).`
    );
  }

  const certificates = (await response.json()) as Record<string, string>;
  const cacheControl = response.headers.get('cache-control') || '';
  const maxAge = Number(cacheControl.match(/max-age=(\d+)/)?.[1] || 300);
  certificateCache = {
    certificates,
    expiresAt: Date.now() + maxAge * 1000,
  };
  return certificates;
}

export async function verifyFirebaseIdToken(
  token: string
): Promise<{ uid: string }> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new FirebaseTokenError('Invalid Firebase ID token.');
  }

  let header: { alg?: unknown; kid?: unknown };
  let claims: FirebaseTokenClaims;
  try {
    header = JSON.parse(
      Buffer.from(parts[0], 'base64url').toString('utf8')
    ) as { alg?: unknown; kid?: unknown };
    claims = JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf8')
    ) as FirebaseTokenClaims;
  } catch {
    throw new FirebaseTokenError('Invalid Firebase ID token.');
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string') {
    throw new FirebaseTokenError('Invalid Firebase ID token signature.');
  }

  let certificates = await getFirebaseCertificates();
  let certificate = certificates[header.kid];
  if (!certificate) {
    certificates = await getFirebaseCertificates(true);
    certificate = certificates[header.kid];
  }
  if (!certificate) {
    throw new FirebaseTokenError('Unknown Firebase signing key.');
  }

  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  if (!verifier.verify(certificate, parts[2], 'base64url')) {
    throw new FirebaseTokenError('Invalid Firebase ID token signature.');
  }

  const now = Math.floor(Date.now() / 1000);
  if (
    claims.aud !== firebaseProjectId ||
    claims.iss !== `https://securetoken.google.com/${firebaseProjectId}` ||
    typeof claims.sub !== 'string' ||
    claims.sub.length === 0 ||
    claims.sub.length > 128 ||
    typeof claims.exp !== 'number' ||
    claims.exp <= now ||
    typeof claims.iat !== 'number' ||
    claims.iat > now + 60 ||
    typeof claims.auth_time !== 'number' ||
    claims.auth_time > now + 60 ||
    claims.email_verified !== true
  ) {
    throw new FirebaseTokenError(
      'Firebase ID token is expired or has invalid claims.'
    );
  }

  return { uid: claims.sub };
}

export async function canUserReadBusiness(
  token: string,
  uid: string,
  businessId: string
): Promise<boolean> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(businessId)) {
    return false;
  }

  const url = new URL(
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseProjectId
    )}/databases/${encodeURIComponent(firebaseDatabaseId)}/documents/businesses/${encodeURIComponent(
      businessId
    )}`
  );
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (response.status === 403 || response.status === 404) {
    return false;
  }
  if (!response.ok) {
    throw new FirebaseServiceError(
      `Could not verify Firestore business access (${response.status}).`
    );
  }

  const document = (await response.json()) as {
    fields?: { ownerId?: { stringValue?: unknown } };
  };
  return document.fields?.ownerId?.stringValue === uid;
}
