import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  UserCheck,
  UserCircle2,
} from 'lucide-react';
import type { AuthUser } from '../types/auth';
import {
  AuthConnectionError,
  bootstrapFirstAdmin,
  fetchAuthStatus,
  loginWithStaffCode,
} from '../services/authApi';

interface LoginViewProps {
  onAuthenticated: (user: AuthUser) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({ onAuthenticated }) => {
  const [isLoadingStatus, setIsLoadingStatus] = useState(false);
  const [needsInitialSetup, setNeedsInitialSetup] = useState(false);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [connectionFailed, setConnectionFailed] = useState(false);

  const checkAuthStatus = React.useCallback(async (silent = false) => {
    if (!silent) {
      setIsLoadingStatus(true);
    }
    setConnectionFailed(false);
    setErrorMsg(null);

    try {
      const status = await fetchAuthStatus(2);
      setNeedsInitialSetup(!status.initialized);
      if (!status.initialized) {
        setCode((prev) => prev || 'ADMIN');
        setName((prev) => prev || 'Quản lý cửa hàng');
      }
    } catch (err) {
      // If mobile browser/PWA needs a top-level proxy cookie handshake, reload once automatically
      if (err instanceof AuthConnectionError && err.kind === 'proxy_cookie') {
        try {
          const lastReload = Number(sessionStorage.getItem('ht23_auth_reload_ts') || '0');
          if (Date.now() - lastReload > 15000) {
            sessionStorage.setItem('ht23_auth_reload_ts', String(Date.now()));
            window.location.reload();
            return;
          }
        } catch {
          // ignore storage errors
        }
      }
      setConnectionFailed(true);
      setErrorMsg(
        err instanceof Error && err.message
          ? err.message
          : 'Không thể kết nối máy chủ xác thực. Vui lòng thử lại.'
      );
    } finally {
      setIsLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void checkAuthStatus(true);
  }, [checkAuthStatus]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg(null);

    const normalizedCode = code.trim().toUpperCase();
    if (!normalizedCode) {
      setErrorMsg('Vui lòng nhập Mã nhân viên.');
      return;
    }
    if (!password) {
      setErrorMsg('Vui lòng nhập mật khẩu.');
      return;
    }

    if (needsInitialSetup) {
      if (name.trim().length < 2) {
        setErrorMsg('Vui lòng nhập họ tên Quản lý.');
        return;
      }
      if (password.length < 4) {
        setErrorMsg('Mật khẩu cần tối thiểu 4 ký tự.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('Mật khẩu nhập lại chưa khớp.');
        return;
      }

      setIsSubmitting(true);
      try {
        const { user } = await bootstrapFirstAdmin({
          code: normalizedCode,
          name: name.trim(),
          password,
        });
        onAuthenticated(user);
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Không thể khởi tạo tài khoản Quản lý.'
        );
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    setIsSubmitting(true);
    try {
      const { user } = await loginWithStaffCode({
        code: normalizedCode,
        password,
      });
      onAuthenticated(user);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Đăng nhập thất bại.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[#f8fafc] text-[#0f172a] flex flex-col justify-center items-center px-4 py-8">
      <div className="w-full max-w-[440px]">
        {/* Store Identity Header */}
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-gradient-to-br from-[#1e40af] via-[#2563eb] to-[#1d4ed8] text-white shadow-[0_12px_28px_rgba(37,99,235,0.32)] mb-4">
            <svg
              className="w-8 h-8"
              viewBox="0 0 48 48"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <path
                d="M14.5 11H33.5L41 20.5L24 39.5L7 20.5L14.5 11Z"
                fill="rgba(255,255,255,0.14)"
                stroke="#ffffff"
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
              <path
                d="M7 20.5H41"
                stroke="#f6dc9b"
                strokeWidth="1.95"
                strokeLinecap="round"
              />
              <path
                d="M14.5 11L18.5 20.5L24 39.5L29.5 20.5L33.5 11"
                stroke="#ffffff"
                strokeWidth="1.85"
                strokeLinejoin="round"
                strokeOpacity="0.95"
              />
              <path
                d="M18.5 20.5L24 11L29.5 20.5"
                stroke="#f6dc9b"
                strokeWidth="1.75"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <p className="text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
            HT23 · 102 QUANG TRUNG · QUẢN LÝ CỬA HÀNG
          </p>
          <h1 className="mt-1.5 text-[23px] md:text-[28px] font-extrabold tracking-[-0.025em] text-[#0f172a]">
            {needsInitialSetup
              ? 'Thiết lập Quản lý lần đầu'
              : 'Đăng nhập hệ thống'}
          </h1>
          <p className="mt-1.5 text-[13px] md:text-[14.5px] text-[#64748b] leading-relaxed">
            {needsInitialSetup
              ? 'Tạo tài khoản Quản lý (Admin) đầu tiên để quản trị cửa hàng và cấp tài khoản cho nhân viên.'
              : 'Sử dụng Mã nhân viên (Mã NV) và mật khẩu do Quản lý cấp.'}
          </p>
        </div>

        {/* Auth Form Card */}
        <div className="rounded-2xl bg-white border border-[#e2e8f0] shadow-[0_8px_30px_rgba(15,23,42,0.05)] p-5 sm:p-7">
          {isLoadingStatus ? (
            <div className="py-10 text-center text-[13.5px] text-[#64748b]">
              Đang kiểm tra trạng thái hệ thống...
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {errorMsg && (
                <div className="rounded-xl border border-[#fecdd3] bg-[#fff1f2] px-3.5 py-2.5 text-[12.5px] md:text-[13.5px] font-medium text-[#be123c] space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                  {connectionFailed && (
                    <div className="flex flex-wrap items-center gap-2 pl-6">
                      <button
                        type="button"
                        onClick={() => void checkAuthStatus()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-[#fecdd3] px-3 py-1.5 text-[12px] font-bold text-[#be123c] hover:bg-[#ffe4e6] cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Thử kết nối lại</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => window.location.reload()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#be123c] px-3 py-1.5 text-[12px] font-bold text-white hover:bg-[#9f1239] cursor-pointer"
                      >
                        <span>Tải lại trang</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label
                  htmlFor="login-staff-code"
                  className="block text-[12px] md:text-[13.5px] font-bold text-[#334155] mb-1.5"
                >
                  Mã nhân viên (Mã NV)
                </label>
                <div className="relative">
                  <UserCircle2 className="w-4 h-4 text-[#94a3b8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-staff-code"
                    type="text"
                    autoComplete="username"
                    autoCapitalize="characters"
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    placeholder="VD: ADMIN hoặc HTJ1231"
                    className="w-full h-[46px] pl-10 pr-3.5 rounded-xl border border-[#cbd5e1] bg-white text-[14px] md:text-[15px] font-semibold font-mono-code text-[#0f172a] placeholder:font-sans placeholder:font-normal placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15 focus:outline-none"
                  />
                </div>
              </div>

              {needsInitialSetup && (
                <div>
                  <label
                    htmlFor="setup-admin-name"
                    className="block text-[12px] md:text-[13.5px] font-bold text-[#334155] mb-1.5"
                  >
                    Họ tên Quản lý
                  </label>
                  <div className="relative">
                    <UserCheck className="w-4 h-4 text-[#94a3b8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="setup-admin-name"
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="VD: Lâm Đạo Thắng"
                      className="w-full h-[46px] pl-10 pr-3.5 rounded-xl border border-[#cbd5e1] bg-white text-[14px] md:text-[15px] font-medium text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="login-password"
                  className="block text-[12px] md:text-[13.5px] font-bold text-[#334155] mb-1.5"
                >
                  {needsInitialSetup ? 'Tạo mật khẩu Quản lý' : 'Mật khẩu'}
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-[#94a3b8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={needsInitialSetup ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Nhập mật khẩu..."
                    className="w-full h-[46px] pl-10 pr-11 rounded-xl border border-[#cbd5e1] bg-white text-[14px] md:text-[15px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#64748b] hover:text-[#0f172a] cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {needsInitialSetup && (
                <div>
                  <label
                    htmlFor="setup-confirm-password"
                    className="block text-[12px] md:text-[13.5px] font-bold text-[#334155] mb-1.5"
                  >
                    Xác nhận mật khẩu
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-[#94a3b8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="setup-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Nhập lại mật khẩu..."
                      className="w-full h-[46px] pl-10 pr-3.5 rounded-xl border border-[#cbd5e1] bg-white text-[14px] md:text-[15px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full h-[48px] mt-1 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] active:scale-[0.99] disabled:opacity-60 text-white text-[14px] md:text-[15.5px] font-bold shadow-[0_4px_14px_rgba(37, 99, 235,0.25)] transition-all cursor-pointer"
              >
                {isSubmitting
                  ? 'Đang xử lý...'
                  : needsInitialSetup
                  ? 'Tạo tài khoản Quản lý & Bắt đầu'
                  : 'Đăng nhập'}
              </button>
            </form>
          )}
        </div>

        {/* Role Scope Reminder */}
        <div className="mt-4 rounded-xl bg-white/80 border border-[#e2e8f0] px-4 py-3 text-[11.5px] md:text-[13px] text-[#64748b] space-y-1">
          <p>
            <strong className="text-[#1e293b]">Quản lý (Admin):</strong> Toàn quyền trên tất cả phân hệ và quản lý tài khoản đồng bộ đám mây.
          </p>
          <p>
            <strong className="text-[#1e293b]">Nhân viên:</strong> Khi nhập liệu ở các mục chọn nhân viên chỉ chọn được tên của chính mình; chỉ sửa được dòng đơn của mình (riêng <strong className="font-mono-code text-[#2563eb]">HTJ1231</strong>, <strong className="font-mono-code text-[#2563eb]">HTJ213</strong> được chọn và thao tác cho tất cả nhân viên).
          </p>
        </div>
      </div>
    </div>
  );
};
