"use client";

export function QrFrame({ svg, children }: { svg: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <div
        className="flex items-center justify-center rounded-2xl bg-white p-5 [&_svg]:h-auto [&_svg]:w-[220px]"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      {children}
    </div>
  );
}
