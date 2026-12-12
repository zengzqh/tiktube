import { useEffect, useState } from "react";

const landscape = "(orientation: landscape)";

/** A manual reveal survives swipes and resize events until the orientation actually changes. */
export function useCleanScreen() {
  const [clean, setClean] = useState(() => window.matchMedia(landscape).matches);
  useEffect(() => {
    const media = window.matchMedia(landscape);
    const rotate = () => setClean(media.matches);
    media.addEventListener("change", rotate);
    return () => media.removeEventListener("change", rotate);
  }, []);
  return { clean, setClean };
}
