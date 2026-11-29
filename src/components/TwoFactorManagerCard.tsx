import React from 'react';
import { CheckCircle2, ShieldAlert, ShieldCheck, Smartphone } from 'lucide-react';
import { auth } from '../lib/firebase';
import type { AuthUser } from '../types';

interface TwoFactorManagerCardProps {
  user: AuthUser;
  onUserUpdated?: (nextUser: AuthUser) => void;
  onNotify?: (msg: string) => void;
}

export const TwoFactorManagerCard: React.FC<TwoFactorManagerCardProps> = ({ user }) => {
  const providerIds = auth.currentUser?.providerData?.map((p) => p.providerId) || [];
  const hasGoogleProvider = providerIds.includes('google.com');
  const hasPasswordProvider = providerIds.includes('password');
  const roleLabel = user.role === 'SUPER_ADMIN' ? 'Super Admin' : 'League Ops';

  return (
    <div className="p-5 bg-[#12161F] border border-white/[0.08] rounded-[6px] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5">
          <Smartphone className="w-4 h-4 text-[#00F0FF]" />
          <div>
            <h2 className="font-display text-lg font-bold uppercase text-[#F8FAFC]">
              Proteksi Autentikasi &amp; Verifikasi 2 Langkah
            </h2>
            <p className="text-xs text-[#94A3B8]">
              {hasGoogleProvider
                ? `Akses akun ${roleLabel} terhubung dengan Google OAuth dan verifikasi email.`
                : `Akses akun ${roleLabel} saat ini menggunakan ${hasPasswordProvider ? 'Email & Password' : 'Link Email'} terverifikasi.`}
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] border font-telemetry text-[11px] font-bold uppercase ${
            hasGoogleProvider
              ? 'bg-[#CCFF00]/15 border-[#CCFF00]/50 text-[#CCFF00]'
              : 'bg-[#FACC15]/15 border-[#FACC15]/50 text-[#FACC15]'
          }`}
        >
          {hasGoogleProvider ? (
            <ShieldCheck className="w-3.5 h-3.5" />
          ) : (
            <ShieldAlert className="w-3.5 h-3.5" />
          )}
          {hasGoogleProvider ? 'GOOGLE OAUTH AKTIF' : 'EMAIL AUTH (TANPA 2FA)'}
        </span>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 bg-[#0A0C10] border border-white/[0.08] rounded-[5px]">
        <div className="space-y-1">
          <div className="font-telemetry text-xs font-bold text-[#F8FAFC] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#CCFF00]" />
            Akun Terverifikasi: {user.email}
          </div>
          <p className="text-xs text-[#94A3B8]">
            {hasGoogleProvider
              ? 'Pastikan Verifikasi 2 Langkah (2-Step Verification / Passkey) aktif pada pengaturan keamanan Google Account Anda untuk proteksi penuh.'
              : 'Disarankan masuk menggunakan Google Sign-In dengan 2-Step Verification aktif untuk perlindungan akun istimewa yang lebih kuat dibanding password saja.'}
          </p>
        </div>
      </div>
    </div>
  );
};
