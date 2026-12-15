"use client";

import { useRouter } from "next/navigation";

export default function HeroSection() {
  const router = useRouter();

  return (
    <section className="relative flex min-h-[90vh] flex-col items-center justify-center overflow-hidden px-6 pt-32 pb-20">
      {/* Glow effect */}
      <div className="pointer-events-none absolute top-0 left-1/2 h-[500px] w-[1000px] -translate-x-1/2 rounded-full bg-[#f97815]/10 blur-[120px]"></div>

      <div className="relative z-10 flex w-full max-w-4xl flex-col items-center gap-8 text-center">
        {/* Version badge */}
        <div className="inline-flex items-center gap-2 rounded-full border border-[#3a2f27] bg-[#23180f]/50 px-3 py-1 text-xs font-medium text-[#f97815]">
          <span className="flex h-2 w-2 animate-pulse rounded-full bg-[#f97815]"></span>
          v1.0 is now live
        </div>

        {/* Main heading */}
        <h1 className="text-4xl font-black leading-[1.1] tracking-tight sm:text-5xl md:text-7xl">
          One Endpoint for <br />
          <span className="text-[#f97815]">All AI Providers</span>
        </h1>

        {/* Description */}
        <p className="mx-auto max-w-2xl text-base font-light text-gray-400 sm:text-lg md:text-xl">
          AI endpoint proxy with web dashboard - A JavaScript port of CLIProxyAPI. Works seamlessly with Claude Code, OpenAI Codex, Cline, RooCode, and other CLI tools.
        </p>

        {/* CTA Buttons */}
        <div className="flex w-full flex-wrap items-center justify-center gap-4">
          <button
            onClick={() => router.push("/dashboard")}
            className="flex h-12 items-center gap-2 rounded-lg bg-[#f97815] px-8 text-base font-bold text-[#181411] shadow-[0_0_15px_rgba(249,120,21,0.4)] transition-all hover:bg-[#e0650a] hover:shadow-[0_0_25px_rgba(249,120,21,0.55)]"
          >
            <span className="material-symbols-outlined">rocket_launch</span>
            Get Started
          </button>
          <a
            href="https://github.com/decolua/HydraROUTER"
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-12 items-center gap-2 rounded-lg border border-[#3a2f27] bg-[#23180f] px-8 text-base font-bold text-white transition-all hover:bg-[#3a2f27]"
          >
            <span className="material-symbols-outlined">code</span>
            View on GitHub
          </a>
        </div>

        <div className="mt-2 grid w-full max-w-2xl grid-cols-3 gap-3 text-center">
          {[
            { value: "50+", label: "Providers" },
            { value: "1", label: "OpenAI-compatible endpoint" },
            { value: "0", label: "Client changes" },
          ].map((stat) => (
            <div key={stat.label} className="rounded-xl border border-[#3a2f27] bg-[#23180f]/40 px-3 py-4">
              <p className="text-2xl font-bold text-white">{stat.value}</p>
              <p className="mt-1 text-xs text-gray-400">{stat.label}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

