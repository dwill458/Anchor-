import { env } from '@/lib/env';

/**
 * Reserved slot for "Order a Framed Print" (print-on-demand). Hidden unless
 * NEXT_PUBLIC_FEATURE_PRINT_ORDERS=true. When POD is wired, replace the disabled button with the
 * order flow; the paywall layout already leaves room for it under the primary CTA.
 */
export function PrintOrderSlot({ anchorId }: { anchorId: string }) {
  if (!env.features.printOrders) return null;
  return (
    <div className="mt-4 border-t border-bone/10 pt-4" data-slot="print-order" data-anchor-id={anchorId}>
      <button type="button" className="w-full rounded-full border border-bone/20 py-3.5 text-[15px] text-bone-2" disabled aria-disabled>
        Order a Framed Print <span className="text-[12px] text-bone-3">· Coming soon</span>
      </button>
    </div>
  );
}
