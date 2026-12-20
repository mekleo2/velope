"use client";

import Link from "next/link";
import { Shell, Card } from "@/components/kit";

const steps = [
  ["Receive", "Clients pay a shared EVM receive address. They do not see your main wallet or pocket balance.", "/receive"],
  ["Swap", "Rebalance inside the pocket with one off-chain signature and no BSC gas.", "/swap"],
  ["Pay out", "Settle to any BSC address. Your main wallet does not appear on that payout.", "/pay"],
];

export default function HomePage() {
  return (
    <Shell>
      <div className="grid gap-4">
        <Card title="Get paid. Hold. Pay out.">
          <p>
            Velope is a private pocket on NEAR confidential balances for people who invoice, pay
            contractors, or fund a fresh wallet on BNB Smart Chain. Private by default inside the
            pocket. A payment receipt only when you export one.
          </p>
          <p className="text-sm text-muted">
            Inbound and outbound timing and amounts are decoupled. A self-shield deposit from your
            own wallet remains public on BSC.
          </p>
        </Card>
        <div className="grid gap-3 md:grid-cols-3">
          {steps.map(([title, copy, href]) => (
            <Link key={href} href={href} className="rounded-card border border-line bg-surface-2 p-4">
              <h2 className="display text-xl">{title}</h2>
              <p className="mt-2 text-sm text-muted">{copy}</p>
            </Link>
          ))}
        </div>
      </div>
    </Shell>
  );
}
