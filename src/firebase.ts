import { initializeApp } from 'firebase/app';
import {
  browserPopupRedirectResolver,
  getAuth,
  GoogleAuthProvider,
  inMemoryPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

export const firebaseApp = initializeApp(firebaseConfig);
const firestoreDatabaseId =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  'ai-studio-qunlnthng-beb64db8-6a87-4c6b-ad95-d997ae38c0e7';

function createCloudFirestore(): Firestore {
  try {
    return initializeFirestore(
      firebaseApp,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firestoreDatabaseId
    );
  } catch {
    return getFirestore(firebaseApp, firestoreDatabaseId);
  }
}

export const db: Firestore = createCloudFirestore();

function createCloudAuth(): Auth {
  try {
    return initializeAuth(firebaseApp, {
      persistence: inMemoryPersistence,
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(firebaseApp);
  }
}

export const auth: Auth = createCloudAuth();

export function formatCloudSyncError(
  error: unknown,
  fallback = 'Không thể kết nối đám mây. Vui lòng kiểm tra kết nối mạng và thử lại.'
): string {
  const errObj = error as { code?: unknown; message?: unknown } | null;
  const code = typeof errObj?.code === 'string' ? errObj.code.toLowerCase() : '';
  const msg = (
    typeof errObj?.message === 'string'
      ? errObj.message
      : error instanceof Error
      ? error.message
      : String(error ?? '')
  ).toLowerCase();

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'Thiết bị đang mất kết nối Internet. Không thể đồng bộ dữ liệu lên đám mây.';
  }
  if (
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    msg.includes('client is offline') ||
    msg.includes('failed to fetch') ||
    msg.includes('network')
  ) {
    return 'Không thể kết nối tới máy chủ đám mây (lỗi mạng hoặc dịch vụ tạm gián đoạn). Vui lòng kiểm tra Internet và thử lại.';
  }
  if (code.includes('permission') || msg.includes('permission') || msg.includes('insufficient permissions')) {
    return 'Chưa đủ quyền đồng bộ dữ liệu với đám mây. Vui lòng thử lại hoặc liên hệ Quản trị viên.';
  }
  if (code.includes('resource-exhausted') || msg.includes('quota')) {
    return 'Hệ thống đám mây đang quá tải tạm thời. Vui lòng thử lại sau ít phút.';
  }
  return fallback;
}

export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
] as const;

const googleSelectAccountProvider = new GoogleAuthProvider();
googleSelectAccountProvider.setCustomParameters({ prompt: 'select_account' });

const googleAutoProvider = new GoogleAuthProvider();

const googleDriveProvider = new GoogleAuthProvider();
GOOGLE_DRIVE_SCOPES.forEach((scope) => googleDriveProvider.addScope(scope));
googleDriveProvider.setCustomParameters({ prompt: 'select_account' });

// In-memory cache for Google Drive OAuth access token (never stored in localStorage/sessionStorage)
let cachedDriveAccessToken: string | null = null;
let cachedDriveTokenExpiresAt = 0;

onAuthStateChanged(auth, (user) => {
  if (!user) {
    cachedDriveAccessToken = null;
    cachedDriveTokenExpiresAt = 0;
  }
});

export function getDriveAccessToken(): string | null {
  if (!cachedDriveAccessToken) return null;
  if (cachedDriveTokenExpiresAt > 0 && Date.now() >= cachedDriveTokenExpiresAt) {
    cachedDriveAccessToken = null;
    cachedDriveTokenExpiresAt = 0;
    return null;
  }
  return cachedDriveAccessToken;
}

export function clearDriveAccessToken(): void {
  cachedDriveAccessToken = null;
  cachedDriveTokenExpiresAt = 0;
}

export async function signInWithGoogleDrive(): Promise<{ user: User; accessToken: string }> {
  const result = await signInWithPopup(auth, googleDriveProvider, browserPopupRedirectResolver);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Không nhận được quyền truy cập Google Drive. Vui lòng thử đăng nhập lại.');
  }
  cachedDriveAccessToken = credential.accessToken;
  // Standard Google OAuth access tokens expire after 60 minutes; refresh after 50 minutes
  cachedDriveTokenExpiresAt = Date.now() + 50 * 60 * 1000;
  return { user: result.user, accessToken: credential.accessToken };
}

export interface MobileAuthEnvironment {
  isIos: boolean;
  isStandalonePwa: boolean;
  isInAppBrowser: boolean;
}

export function detectMobileAuthEnvironment(): MobileAuthEnvironment {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { isIos: false, isStandalonePwa: false, isInAppBrowser: false };
  }
  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalonePwa = Boolean(
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
      window.matchMedia?.('(display-mode: standalone)')?.matches
  );
  const isInAppBrowser =
    /Zalo|FBAN|FBAV|FB_IAB|Messenger|Instagram|Line\/|MicroMessenger|TikTok|BytedanceWebview/i.test(
      ua
    );
  return { isIos, isStandalonePwa, isInAppBrowser };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface FirebaseAuthErrorDiagnosis {
  code: string;
  message: string;
  isUserCancelled: boolean;
}

export function formatFirebaseAuthError(error: unknown): FirebaseAuthErrorDiagnosis {
  const errObj = error as { code?: unknown; message?: unknown } | null;
  const code = typeof errObj?.code === 'string' ? errObj.code : '';
  const rawMsg =
    typeof errObj?.message === 'string'
      ? errObj.message
      : error instanceof Error
      ? error.message
      : String(error ?? '');

  if (code === 'auth/in-app-browser') {
    return {
      code: 'auth/in-app-browser',
      message:
        'Trình duyệt trong Zalo/Facebook chặn đăng nhập Google. Hãy bấm dấu 3 chấm góc trên → Chọn "Mở bằng Safari / Chrome" rồi kết nối lại.',
      isUserCancelled: false,
    };
  }

  if (code === 'auth/ios-popup-stalled' || code === 'auth/popup-timeout') {
    const env = detectMobileAuthEnvironment();
    return {
      code,
      message: env.isStandalonePwa
        ? 'Ứng dụng mở từ Màn hình chính iPhone đang bị iOS chặn truyền phiên đăng nhập Google. Hãy mở trang web trực tiếp bằng Safari (và tắt "Chặn cửa sổ bật lên" trong Cài đặt → Safari) rồi thử lại.'
        : 'Cửa sổ đăng nhập Google trên điện thoại bị chặn hoặc đóng trước khi hoàn tất. Hãy kiểm tra Cài đặt → Safari → tắt "Chặn cửa sổ bật lên" rồi bấm Kết nối Google lại.',
      isUserCancelled: false,
    };
  }

  if (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    rawMsg.includes('popup-closed-by-user') ||
    rawMsg.includes('cancelled-popup-request')
  ) {
    return { code: code || 'auth/popup-closed-by-user', message: '', isUserCancelled: true };
  }

  if (code === 'auth/popup-blocked' || rawMsg.includes('popup-blocked')) {
    const env = detectMobileAuthEnvironment();
    return {
      code: 'auth/popup-blocked',
      message: env.isIos
        ? 'Safari trên iPhone đang chặn cửa sổ bật lên (Popup). Vào Cài đặt → Safari → tắt "Chặn cửa sổ bật lên" rồi bấm Kết nối Google lại.'
        : 'Trình duyệt đang chặn cửa sổ đăng nhập Google (Popup). Hãy cho phép mở Popup hoặc mở ứng dụng ở tab mới rồi thử lại.',
      isUserCancelled: false,
    };
  }

  if (code === 'auth/unauthorized-domain' || rawMsg.includes('unauthorized-domain')) {
    const host = typeof window !== 'undefined' ? window.location.hostname : '';
    return {
      code: 'auth/unauthorized-domain',
      message: `Tên miền hiện tại (${host || 'unknown'}) chưa được cấp phép đăng nhập Google trong Firebase. Vui lòng mở bằng link ứng dụng chính thức hoặc thêm tên miền này vào Firebase Authorized Domains.`,
      isUserCancelled: false,
    };
  }

  if (
    code === 'auth/operation-not-supported-in-this-environment' ||
    code === 'auth/web-storage-unsupported' ||
    rawMsg.includes('operation-not-supported-in-this-environment') ||
    rawMsg.includes('web-storage-unsupported')
  ) {
    return {
      code: code || 'auth/web-storage-unsupported',
      message:
        'Trình duyệt đang chặn cookie/bộ nhớ đăng nhập (thường gặp trong chế độ ẩn danh hoặc khung xem trước). Vui lòng mở ứng dụng ở tab Safari/Chrome thường rồi đăng nhập lại.',
      isUserCancelled: false,
    };
  }

  if (code === 'auth/network-request-failed' || rawMsg.includes('network-request-failed')) {
    return {
      code: 'auth/network-request-failed',
      message:
        'Không thể kết nối máy chủ Google do lỗi mạng hoặc trình chặn quảng cáo. Vui lòng kiểm tra kết nối Internet rồi thử lại.',
      isUserCancelled: false,
    };
  }

  if (code === 'auth/internal-error' || rawMsg.includes('internal-error')) {
    return {
      code: 'auth/internal-error',
      message:
        'Cửa sổ đăng nhập Google bị gián đoạn. Hãy mở trang web trực tiếp trong Safari/Chrome và tắt "Chặn cửa sổ bật lên" rồi thử lại.',
      isUserCancelled: false,
    };
  }

  const codeSuffix = code ? ` (${code})` : '';
  return {
    code: code || 'unknown',
    message: `Không thể đăng nhập Google để đồng bộ đám mây${codeSuffix}. Hãy mở ứng dụng trong Safari/Chrome và cho phép Popup.`,
    isUserCancelled: false,
  };
}

export function signInWithGoogleForSchedule(options?: {
  silentAuto?: boolean;
  timeoutMs?: number;
}): Promise<User> {
  const provider = options?.silentAuto ? googleAutoProvider : googleSelectAccountProvider;
  // IMPORTANT: Call signInWithPopup synchronously (no prior await) so iOS Safari & Chrome keep user activation!
  const popupPromise = signInWithPopup(auth, provider, browserPopupRedirectResolver).then(
    (res) => res.user
  );
  const timeoutMs = options?.timeoutMs ?? 45_000;

  return new Promise<User>((resolve, reject) => {
    let settled = false;
    let returnGraceTimer: number | null = null;
    let sawHidden = false;

    const cleanup = () => {
      window.clearTimeout(hardTimer);
      if (returnGraceTimer !== null) {
        window.clearTimeout(returnGraceTimer);
        returnGraceTimer = null;
      }
      document.removeEventListener('visibilitychange', onVisibilityChange);
      unsubscribeAuth();
    };

    const finishResolve = (user: User) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(user);
    };

    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    // If Firebase Auth finishes restoring/signing in via listener, resolve immediately
    const unsubscribeAuth = onAuthStateChanged(auth, (u) => {
      if (u) {
        finishResolve(u);
      }
    });

    // On iOS Safari / iOS Standalone PWA, closing the popup sheet sometimes never notifies Firebase's polling loop.
    // Once the user returns to the app (hidden -> visible), allow a 3.5s grace period for auth completion, then unstick!
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        sawHidden = true;
        if (returnGraceTimer !== null) {
          window.clearTimeout(returnGraceTimer);
          returnGraceTimer = null;
        }
      } else if (document.visibilityState === 'visible' && sawHidden && !settled) {
        if (returnGraceTimer !== null) {
          window.clearTimeout(returnGraceTimer);
        }
        returnGraceTimer = window.setTimeout(() => {
          if (!settled && !auth.currentUser) {
            finishReject({ code: 'auth/ios-popup-stalled', message: 'iOS popup stalled after return' });
          }
        }, 3500);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const hardTimer = window.setTimeout(() => {
      if (!settled && !auth.currentUser) {
        finishReject({ code: 'auth/popup-timeout', message: 'Google sign-in popup timed out' });
      }
    }, timeoutMs);

    popupPromise.then(finishResolve, finishReject);
  });
}

export async function signOutGoogleForSchedule(): Promise<void> {
  cachedDriveAccessToken = null;
  cachedDriveTokenExpiresAt = 0;
  await signOut(auth);
}

export function subscribeFirebaseAuth(
  callback: (user: User | null) => void
): () => void {
  return onAuthStateChanged(auth, callback);
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'store_orders_meta', 'ht23'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  window.setTimeout(() => {
    void testConnection();
  }, 2500);
} else {
  void testConnection();
}
