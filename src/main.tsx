import "./tv/android6-polyfills";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

// 注意：不使用 StrictMode，因为导航层依赖 history 副作用（避免开发模式下重复触发）
createRoot(document.getElementById("root")!).render(<App />);
