import * as React from "react";
import { Monitor } from "lucide-react";

/**
 * Full-screen responsive guard shown only on viewports narrower than 1000px.
 */
export function SmallScreenNotice(): React.ReactElement {
  const [viewportWidth, setViewportWidth] = React.useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 0,
  );

  React.useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return (
    <div
      data-testid="small-screen-notice"
      className="flex min-h-dvh w-full flex-col items-center justify-center bg-[#f4f6f9] p-6 text-center min-[1000px]:hidden"
    >
      <div className="w-full max-w-sm rounded-[4px] border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[3px] border border-amber-200 bg-amber-50 text-amber-600">
          <Monitor className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-base font-bold tracking-tight text-slate-900">
          Screen Not Optimized
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-slate-600">
          Pro Office is not optimized for screens smaller than 1000px. Please maximize your browser
          window or open on a desktop / laptop screen (1000px or wider).
        </p>
        <div className="mt-4 inline-flex items-center gap-2 rounded-[4px] border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-medium text-slate-600 tabular-nums">
          <span>Current: {viewportWidth || "—"}px</span>
          <span className="text-slate-300">&bull;</span>
          <span className="font-semibold text-slate-900">Min: 1000px</span>
        </div>
      </div>
    </div>
  );
}
