import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { vigiarVersao } from "./atualizar.js";

createRoot(document.getElementById("root")).render(<App />);
vigiarVersao();
