export function VelopeMark({ size = 28, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={className} fill="none" aria-hidden="true">
      <rect x="1" y="1" width="30" height="30" rx="8" fill="#090A0B" stroke="rgba(212,175,106,0.45)" />
      <rect x="6.5" y="9.5" width="19" height="14" rx="1.5" stroke="#D4AF6A" strokeWidth="1.6" />
      <path d="M7.2 11.2 16 17.4 24.8 11.2" stroke="#D4AF6A" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

export function VelopeWordmark({ className = "display text-[22px] leading-none text-fg" }: { className?: string }) {
  return <span className={className}>Velope</span>;
}
