import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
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
export const db = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(firebaseApp);

// Keep Google Cloud sync signed in permanently across page reloads & PWA launches
void setPersistence(auth, browserLocalPersistence).catch((err) => {
  console.warn('Firebase Auth local persistence fallback:', err);
});

const googleSelectAccountProvider = new GoogleAuthProvider();
googleSelectAccountProvider.setCustomParameters({ prompt: 'select_account' });

const googleAutoProvider = new GoogleAuthProvider();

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

  if (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    rawMsg.includes('popup-closed-by-user') ||
    rawMsg.includes('cancelled-popup-request')
  ) {
    return { code: code || 'auth/popup-closed-by-user', message: '', isUserCancelled: true };
  }

  if (code === 'auth/popup-blocked' || rawMsg.includes('popup-blocked')) {
    return {
      code: 'auth/popup-blocked',
      message:
        'Trình duyệt đang chặn cửa sổ đăng nhập Google (Popup). Hãy cho phép mở Popup hoặc mở ứng dụng ở tab mới rồi thử lại.',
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
        'Trình duyệt đang chặn cookie/bộ nhớ đăng nhập (thường gặp trong khung xem trước hoặc tab ẩn danh). Vui lòng mở ứng dụng ở tab trình duyệt riêng (Chrome/Safari) rồi đăng nhập lại.',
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
        'Cửa sổ đăng nhập Google bị gián đoạn (thường do trình duyệt chặn cookie bên thứ 3 trong khung xem trước). Hãy bấm mở ứng dụng ở tab mới rồi đăng nhập lại.',
      isUserCancelled: false,
    };
  }

  const codeSuffix = code ? ` (${code})` : '';
  return {
    code: code || 'unknown',
    message: `Không thể đăng nhập Google để đồng bộ đám mây${codeSuffix}. Hãy mở ứng dụng ở tab trình duyệt riêng và cho phép Popup.`,
    isUserCancelled: false,
  };
}

export async function signInWithGoogleForSchedule(options?: {
  silentAuto?: boolean;
}): Promise<User> {
  const provider = options?.silentAuto ? googleAutoProvider : googleSelectAccountProvider;
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function signOutGoogleForSchedule(): Promise<void> {
  await signOut(auth);
}

export function subscribeFirebaseAuth(
  callback: (user: User | null) => void
): () => void {
  return onAuthStateChanged(auth, callback);
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
