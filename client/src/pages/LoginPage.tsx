import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { ApiError } from '../api/http';
import { useAuth } from '../context/AuthContext';

interface LoginForm {
  email: string;
  password: string;
}

/** FR-01: вхід за корпоративною поштою та паролем. */
export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>();

  const redirectTo = (location.state as { from?: string } | null)?.from ?? '/';
  if (user) return <Navigate to={redirectTo} replace />;

  const onSubmit = async ({ email, password }: LoginForm) => {
    setError(null);
    try {
      await login(email, password);
      navigate(redirectTo, { replace: true });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Сервер недоступний, спробуйте пізніше');
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <form onSubmit={handleSubmit(onSubmit)} className="card w-full max-w-sm space-y-4" noValidate>
        <div>
          <h1 className="text-xl font-semibold">Вхід до DR Booking</h1>
          <p className="text-sm text-slate-500">Використайте корпоративну пошту</p>
        </div>

        {/* Помилки — поза <label> і пов'язані через aria-describedby: інакше вони стають частиною
            назви поля для скрінрідерів (дефект D-04). */}
        <div>
          <label htmlFor="login-email" className="label">
            Електронна пошта
          </label>
          <input
            id="login-email"
            type="email"
            autoComplete="username"
            className="input"
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? 'login-email-error' : undefined}
            {...register('email', {
              required: 'Вкажіть електронну пошту',
              pattern: { value: /^\S+@\S+\.\S+$/, message: 'Некоректна адреса' },
            })}
          />
          {errors.email && (
            <span id="login-email-error" role="alert" className="text-xs text-red-600">
              {errors.email.message}
            </span>
          )}
        </div>

        <div>
          <label htmlFor="login-password" className="label">
            Пароль
          </label>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            className="input"
            aria-invalid={errors.password ? true : undefined}
            aria-describedby={errors.password ? 'login-password-error' : undefined}
            {...register('password', { required: 'Вкажіть пароль' })}
          />
          {errors.password && (
            <span id="login-password-error" role="alert" className="text-xs text-red-600">
              {errors.password.message}
            </span>
          )}
        </div>

        {error && <p className="rounded-md bg-red-50 p-2 text-sm text-red-700">{error}</p>}

        <button type="submit" className="btn-primary w-full" disabled={isSubmitting}>
          {isSubmitting ? 'Вхід…' : 'Увійти'}
        </button>
      </form>
    </div>
  );
}
