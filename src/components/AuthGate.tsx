import { useState } from 'react';
import {
  ArrowRight,
  Factory,
  KeyRound,
  Layers,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { usePreferences } from '../contexts/PreferencesContext';
import { getLocalizedAuthError } from '../i18n/erpLabels';
import { BrandLogo } from './BrandLogo';
import { ThemeLanguageControls } from './ThemeLanguageControls';

export function AuthGate() {
  const { signInWithGoogle, signInWithCredentials, authError } = useAuth();
  const { lang, L } = usePreferences();
  const [portalType, setPortalType] = useState<'internal' | 'external_client'>('internal');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleCredentialLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    setSubmitting(true);
    try {
      await signInWithCredentials(username, password, portalType);
    } finally {
      setSubmitting(false);
    }
  };

  const localizedAuthError = getLocalizedAuthError(authError, lang);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-between p-6 md:p-10">
      <div className="max-w-6xl w-full mx-auto flex flex-wrap items-center justify-between gap-4">
        <BrandLogo />
        <div className="flex items-center gap-4">
          <div className="hidden sm:block text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
            {L('Esenyurt Üretim Tesisi · crossyapi.com', 'Esenyurt Production Facility · crossyapi.com')}
          </div>
          <ThemeLanguageControls />
        </div>
      </div>

      <main className="max-w-6xl w-full mx-auto my-auto py-10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        <div className="lg:col-span-6 space-y-6">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 tracking-wide">
            {L(
              'Cross Yapı Tasarım · Bulut Tabanlı Fabrika ERP & Marka Yetkilisi Portalı',
              'Cross Yapı Tasarım · Cloud Factory ERP & Brand Representative Portal',
            )}
          </div>
          <h1 className="text-3xl md:text-4xl font-display font-bold text-slate-900 dark:text-white tracking-tight leading-[1.12] text-balance">
            {L(
              'Kozmetik stant üretiminde tasarımdan mağaza montajına tek merkez.',
              'One central hub for cosmetic display production from design to store installation.',
            )}
          </h1>
          <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
            {L(
              'Flormar, NOTE Cosmetics, Alix Avien, b.colour ve The Purest Solutions gibi markalar için yürütülen projeleri, malzeme reçetelerini, 8 atölye istasyonunu, kalite kontrolü, finansı ve marka yetkilisi sipariş takibini aynı bulut çalışma alanında yönetin.',
              'Manage projects, bills of materials, 8 workshop stations, quality control, finance, and brand representative order tracking for brands like Flormar, NOTE Cosmetics, Alix Avien, b.colour, and The Purest Solutions in one unified cloud workspace.',
            )}
          </p>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 pb-2.5 border-b border-slate-100 dark:border-slate-800">
              {L('Entegre Fabrika & Portal Yetenekleri', 'Integrated Factory & Portal Capabilities')}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="flex items-start gap-2.5">
                <Factory className="w-4 h-4 text-slate-700 dark:text-slate-300 mt-0.5 shrink-0" />
                <div>
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    {L('8 İstasyonlu Atölye & TV', '8-Station Workshop & TV')}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                    {L(
                      'Ahşap CNC, Metal CNC, Pleksi, Boyahane, Baskı, LED, KK & Sevkiyat',
                      'Wood CNC, Metal CNC, Acrylic, Paint Shop, Print, LED, QC & Shipping',
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <Layers className="w-4 h-4 text-slate-700 dark:text-slate-300 mt-0.5 shrink-0" />
                <div>
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    {L('Marka CRM & Reçete', 'Brand CRM & BOM')}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                    {L(
                      'Malzeme/RAL kartelası ve otomatik stok rezervasyonu',
                      'Material/RAL specs and automatic stock reservation',
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-slate-700 dark:text-slate-300 mt-0.5 shrink-0" />
                <div>
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    {L('Modül Bazlı Yetki Matrisi', 'Module Permission Matrix')}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                    {L(
                      'Yönetici onaylı bölüm erişimi ve istasyon kilidi',
                      'Admin-approved department access and station lock',
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <Users className="w-4 h-4 text-slate-700 dark:text-slate-300 mt-0.5 shrink-0" />
                <div>
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    {L('Marka Yetkilisi Portalı', 'Brand Representative Portal')}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                    {L(
                      'Markaya özel sipariş açma ve anlık üretim aşaması takibi',
                      'Brand-specific order requests and live production tracking',
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Sign-in Card */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 md:p-7 space-y-6">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                {L('Sisteme Giriş Yap', 'Sign In to Workspace')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {L(
                  'İç personel veya marka yetkilisi hesabınızla oturum açın',
                  'Sign in with your internal staff or brand representative account',
                )}
              </p>
            </div>
            <KeyRound className="w-5 h-5 text-slate-400 dark:text-slate-500 shrink-0" />
          </div>

          {/* Account Type Switch */}
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setPortalType('internal')}
              className={`py-2 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                portalType === 'internal'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {L('İç Personel Girişi', 'Internal Staff')}
            </button>
            <button
              type="button"
              onClick={() => setPortalType('external_client')}
              className={`py-2 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                portalType === 'external_client'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {L('Marka Yetkilisi', 'Brand Representative')}
            </button>
          </div>

          <form onSubmit={handleCredentialLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                {portalType === 'external_client'
                  ? L('Marka Yetkilisi Kullanıcı Adı', 'Brand Representative Username')
                  : L('Personel Kullanıcı Adı veya E-posta', 'Staff Username or Email')}
              </label>
              <input
                required
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={
                  portalType === 'external_client'
                    ? L('Örn: flormar.yetkili', 'e.g. flormar.rep')
                    : L('Örn: hasan.usta', 'e.g. hasan.usta')
                }
                className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-slate-500 dark:focus:border-slate-400"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                {L('Şifre', 'Password')}
              </label>
              <input
                required
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-slate-500 dark:focus:border-slate-400"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 text-sm font-medium rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>
                {submitting
                  ? L('Giriş Yapılıyor...', 'Signing In...')
                  : portalType === 'external_client'
                    ? L('Marka Portalına Gir', 'Enter Brand Portal')
                    : L('Personel Hesabıyla Gir', 'Sign In as Staff')}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {portalType === 'internal' && (
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
                {L(
                  'veya kurumsal Google Workspace hesabınızla devam edin',
                  'or continue with your corporate Google Workspace account',
                )}
              </div>
              <button
                type="button"
                onClick={signInWithGoogle}
                className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <span>
                  {L('Google Hesabı ile Çalışma Alanına Gir', 'Sign In with Google Account')}
                </span>
              </button>
            </div>
          )}

          {portalType === 'external_client' && (
            <div className="p-3 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              {L(
                'Marka yetkilisi portalı kullanıcı adı ve şifreniz Cross Yapı Tasarım yöneticiniz veya proje sorumlunuz tarafından tanımlanır. Giriş yaptığınızda yalnızca markanıza ait sipariş ve üretim aşamalarını görüntülersiniz.',
                'Your brand representative portal username and password are provided by your Cross Yapı Tasarım administrator or project manager. Once signed in, you will only view orders and production stages belonging to your brand.',
              )}
            </div>
          )}

          {localizedAuthError && (
            <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/70 rounded-lg text-xs text-red-700 dark:text-red-300 leading-relaxed">
              {localizedAuthError}
            </div>
          )}
        </div>
      </main>

      <footer className="max-w-6xl w-full mx-auto pt-6 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
        <span>Osmangazi Mah. 3215 Sokak No:10/1, Esenyurt / İstanbul</span>
        <span>+90 212 283 17 07 · info@crossyapi.com</span>
      </footer>
    </div>
  );
}
