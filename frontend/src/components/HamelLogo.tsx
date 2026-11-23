import { useId } from 'react';

export function HamelLogo({ size = 24, title = 'HAMEL' }: { size?: number; title?: string }) {
  const gradientId = useId();
  return <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-label={title}>
    <title>{title}</title>
    <defs><linearGradient id={gradientId} x1="8" y1="8" x2="24" y2="24" gradientUnits="userSpaceOnUse"><stop stopColor="#5EEAD4" /><stop offset="1" stopColor="#60A5FA" /></linearGradient></defs>
    <rect x="1" y="1" width="30" height="30" rx="8" fill="#1C1F24" stroke="rgba(255,255,255,.14)" />
    <path d="M10 8.5v15M22 8.5v15M10 16h12" fill="none" stroke={`url(#${gradientId})`} strokeWidth="3.1" strokeLinecap="round" />
  </svg>;
}
