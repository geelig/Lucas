import { useId } from 'react';

export function LucasTermLogo({ size = 24, title = 'LucasTerm' }: { size?: number; title?: string }) {
  const gradientId = useId();
  return <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-label={title}>
    <title>{title}</title>
    <defs><linearGradient id={gradientId} x1="16" y1="20" x2="26" y2="24" gradientUnits="userSpaceOnUse"><stop stopColor="#6796E6" /><stop offset="1" stopColor="#66D9EF" /></linearGradient></defs>
    <rect x="1" y="1" width="30" height="30" rx="8" fill="#1C1F24" stroke="rgba(255,255,255,.14)" />
    <path d="m9 9 7 7-7 7" fill="none" stroke="#F8F8F2" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M18 23h6" fill="none" stroke={`url(#${gradientId})`} strokeWidth="2.5" strokeLinecap="round" />
  </svg>;
}
