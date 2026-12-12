import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, ArrowUpRight } from 'lucide-react';
import { useAuth } from '../context/auth';
import ThemeToggle from '../components/ThemeToggle';
import logo from '../assests/logo.jpeg';


export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = location.state?.from?.pathname || '/dashboard';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login({ email: email.trim(), password });
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err.message || 'Unable to sign in. Please check your credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col justify-center bg-[#F4F5F8] px-4 py-10 text-zinc-900 transition-colors dark:bg-zinc-950 dark:text-zinc-100 sm:px-6">
      {/* Top Right Theme Toggle Pill */}
      <div className="fixed right-4 top-4 z-10 rounded-full bg-white p-1 shadow-xs ring-1 ring-zinc-200/70 dark:bg-zinc-900 dark:ring-zinc-800 sm:right-6 sm:top-6">
        <ThemeToggle />
      </div>

      {/* Centered Single Form Card */}
      <div className="mx-auto w-full max-w-md sm:max-w-lg">
        <div className="rounded-[28px] bg-white p-6 shadow-sm ring-1 ring-zinc-200/60 dark:bg-zinc-900 dark:ring-zinc-800 sm:p-10">

          {/* Card Header with Custom Logo */}
          <div className="mb-7 text-center">
            <div className="mx-auto mb-4 h-14 w-14 overflow-hidden rounded-2xl shadow-sm ring-2 ring-[#FF6B2C]/25">
              <img
                src={logo}
                alt="ShieldOps Admin Logo"
                className="h-full w-full object-cover"
              />
            </div>

            <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-white sm:text-3xl">
              ShieldOps Admin
            </h1>
          </div>

          {/* Error Alert */}
          {error && (
            <div className="mb-6 flex items-center gap-2.5 rounded-2xl bg-[#FFF1EC] px-4 py-3 text-sm font-medium text-[#D9480F] ring-1 ring-[#FF6B2C]/30 dark:bg-orange-500/10 dark:text-orange-300">
              <span className="h-2 w-2 shrink-0 rounded-full bg-[#FF6B2C]" />
              {error}
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Email Address */}
            <div>
              <label
                htmlFor="email-address"
                className="mb-1.5 block text-xs font-semibold text-zinc-600 dark:text-zinc-300"
              >
                Email Address
              </label>
              <input
                id="email-address"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter Your Email Address"
                className="w-full rounded-2xl border border-zinc-200 bg-[#F8F9FB] px-4 py-3 text-sm text-zinc-900 transition placeholder:text-zinc-400 focus:border-[#FF6B2C] focus:bg-white focus:outline-none focus:ring-4 focus:ring-[#FF6B2C]/15 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-[#FF7A3D]"
              />
            </div>

            {/* Password (Full Width with Eye Toggle) */}
            <div>
              <label
                htmlFor="password"
                className="mb-1.5 block text-xs font-semibold text-zinc-600 dark:text-zinc-300"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter Your Password"
                  className="w-full rounded-2xl border border-zinc-200 bg-[#F8F9FB] py-3 pl-4 pr-11 text-sm text-zinc-900 transition placeholder:text-zinc-400 focus:border-[#FF6B2C] focus:bg-white focus:outline-none focus:ring-4 focus:ring-[#FF6B2C]/15 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-[#FF7A3D]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-xl p-1.5 text-zinc-400 transition hover:bg-orange-50 hover:text-[#F2541B] dark:hover:bg-zinc-800 dark:hover:text-[#FF7A3D] cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Submit Pill Button in Reference Orange Gradient */}
            <button
              type="submit"
              disabled={submitting}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#FF7A3D] to-[#F2541B] py-3.5 text-sm font-semibold text-white shadow-sm transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Signing in...' : 'Sign In'}
              {!submitting && <ArrowUpRight className="h-4 w-4" />}
            </button>
          </form>

          {/* Footer Link in Theme Orange */}
          <p className="mt-6 text-center text-sm text-zinc-500 dark:text-zinc-400">
            Need an admin account?{' '}
            <Link
              to="/register"
              className="font-semibold text-[#F2541B] hover:underline dark:text-[#FF7A3D]"
            >
              Register
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}