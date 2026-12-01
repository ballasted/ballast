import { logoForChain, isRoundLogo } from "@/lib/chains/registry";
import { cn } from "@/lib/cn";

// The ONE chain mark. Reads the official logo file path from the chain registry
// (web/public/chain/…) by chain id (number) or network key ("solana"/"bnb"/…), so a
// logo lives in exactly one place and is never drawn/recolored in code. Rendered as
// a plain <img> at an explicit pixel box with object-contain, so a high-res PNG/SVG
// stays crisp at 1x/2x and is never stretched. Elysium's round transparent PNG gets
// rounded-full so it reads round; other marks render as-is.
export function ChainLogo({
  chainId,
  size = 16,
  className,
  alt,
}: {
  chainId: number | string;
  size?: number;
  className?: string;
  alt?: string;
}) {
  const src = logoForChain(chainId);
  if (!src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt ?? ""}
      aria-hidden={alt ? undefined : true}
      width={size}
      height={size}
      draggable={false}
      style={{ width: size, height: size }}
      className={cn("shrink-0 object-contain", isRoundLogo(chainId) && "rounded-full", className)}
    />
  );
}
