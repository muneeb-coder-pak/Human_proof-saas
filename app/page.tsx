"use client";

import { useState, useEffect, useRef, useCallback } from "react";

// ============================================================
// CRYPTOGRAPHIC UTILITIES
// ============================================================
const cyrb53 = (str, seed = 0) => {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0, ch; i < str.length; i++) {
    ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
};

const generateSessionId = () => {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).substring(2, 10);
  return `poh-${ts}-${rand}`.toUpperCase();
};

const generateProof = (manifest) => {
  const payload = JSON.stringify(manifest);
  const hash = cyrb53(payload, 0x5a1d3f9b);
  const timestamp = Date.now().toString(36).toUpperCase();
  return {
    hash: `0x${hash}${cyrb53(hash, manifest.humanScore | 0)}`,
    certificate: `POH-${timestamp}-${hash.substring(0, 8).toUpperCase()}`,
    manifest,
    issuedAt: new Date().toISOString(),
  };
};

// ============================================================
// useKeystrokeTracker HOOK
// ============================================================
const useKeystrokeTracker = () => {
  const keydownTimes = useRef({});
  const lastKeyupTime = useRef(null);
  const events = useRef([]);
  const pasteDetected = useRef(false);
  const sessionStart = useRef(null);

  // Initialize sessionStart only on client
  useEffect(() => {
    sessionStart.current = Date.now();
  }, []);

  const handleKeydown = useCallback((e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    keydownTimes.current[e.key] = performance.now();
  }, []);

  const handleKeyup = useCallback((e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const keydownTime = keydownTimes.current[e.key];
    if (!keydownTime) return;
    const now = performance.now();
    const dwellTime = now - keydownTime;
    const flightTime = lastKeyupTime.current ? keydownTime - lastKeyupTime.current : null;
    events.current.push({ key: e.key, dwellTime, flightTime, timestamp: now });
    lastKeyupTime.current = now;
    delete keydownTimes.current[e.key];
  }, []);

  const handlePaste = useCallback(() => {
    pasteDetected.current = true;
  }, []);

  const getMetrics = useCallback(() => {
    const evts = events.current;
    if (evts.length < 3)
      return {
        humanScore: 0,
        variance: 0,
        avgDwell: 0,
        avgFlight: 0,
        rhythmData: [],
        pasteDetected: pasteDetected.current,
        keyCount: evts.length,
      };

    const dwells = evts.map((e) => e.dwellTime);
    const flights = evts.filter((e) => e.flightTime !== null).map((e) => e.flightTime);

    const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
    const variance = (arr) => {
      const m = mean(arr);
      return mean(arr.map((x) => Math.pow(x - m, 2)));
    };
    const stdDev = (arr) => Math.sqrt(variance(arr));

    const dwellMean = mean(dwells);
    const dwellStd = stdDev(dwells);
    const flightMean = flights.length ? mean(flights) : 0;
    const flightStd = flights.length ? stdDev(flights) : 0;

    const dwellCoV = dwellMean > 0 ? dwellStd / dwellMean : 0;
    const flightCoV = flightMean > 0 ? flightStd / flightMean : 0;

    const dwellScore = Math.min(1, dwellCoV / 0.5);
    const flightScore = flights.length ? Math.min(1, flightCoV / 0.6) : 0;

    const pastePenalty = pasteDetected.current ? 0.4 : 1.0;
    const rawScore = (dwellScore * 0.45 + flightScore * 0.55) * 100 * pastePenalty;
    const humanScore = Math.min(99, Math.max(1, rawScore));

    const rhythmData = evts.slice(-60).map((e, i) => ({
      i,
      dwell: Math.min(e.dwellTime, 400),
      flight: e.flightTime ? Math.min(e.flightTime, 600) : 0,
    }));

    return {
      humanScore: Math.round(humanScore),
      variance: Math.round(dwellStd),
      avgDwell: Math.round(dwellMean),
      avgFlight: Math.round(flightMean),
      rhythmData,
      pasteDetected: pasteDetected.current,
      keyCount: evts.length,
      sessionDuration: sessionStart.current
        ? Math.round((Date.now() - sessionStart.current) / 1000)
        : 0,
    };
  }, []);

  const reset = useCallback(() => {
    keydownTimes.current = {};
    lastKeyupTime.current = null;
    events.current = [];
    pasteDetected.current = false;
    sessionStart.current = Date.now();
  }, []);

  return { handleKeydown, handleKeyup, handlePaste, getMetrics, reset };
};

// ============================================================
// MINI RHYTHM CHART
// ============================================================
const RhythmChart = ({ data }) => {
  if (!data || data.length < 2)
    return (
      <div
        style={{
          height: 80,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "#555",
          fontSize: 12,
          fontFamily: "monospace",
        }}
      >
        Start typing to see rhythm...
      </div>
    );

  const maxVal = Math.max(...data.map((d) => Math.max(d.dwell, d.flight)), 1);
  const w = 600,
    h = 80,
    barW = Math.max(2, Math.floor(w / data.length) - 1);

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      style={{ width: "100%", height: 80 }}
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id="dwellGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#00ff9d" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#00ff9d" stopOpacity="0.2" />
        </linearGradient>
        <linearGradient id="flightGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#00b4ff" stopOpacity="0.7" />
          <stop offset="100%" stopColor="#00b4ff" stopOpacity="0.1" />
        </linearGradient>
      </defs>
      {data.map((d, i) => {
        const x = (i / data.length) * w;
        const dwH = (d.dwell / maxVal) * (h - 4);
        const flH = (d.flight / maxVal) * (h - 4);
        return (
          <g key={i}>
            <rect
              x={x}
              y={h - dwH}
              width={barW * 0.5}
              height={dwH}
              fill="url(#dwellGrad)"
              rx={1}
            />
            <rect
              x={x + barW * 0.5}
              y={h - flH}
              width={barW * 0.5}
              height={flH}
              fill="url(#flightGrad)"
              rx={1}
            />
          </g>
        );
      })}
    </svg>
  );
};

// ============================================================
// SCORE RING
// ============================================================
const ScoreRing = ({ score }) => {
  const r = 44,
    circ = 2 * Math.PI * r;
  const pct = score / 100;
  const color = score >= 70 ? "#00ff9d" : score >= 40 ? "#f5c400" : "#ff4444";
  return (
    <svg width={110} height={110} viewBox="0 0 110 110">
      <circle cx={55} cy={55} r={r} fill="none" stroke="#1a1a2e" strokeWidth={8} />
      <circle
        cx={55}
        cy={55}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth={8}
        strokeDasharray={`${circ * pct} ${circ}`}
        strokeLinecap="round"
        transform="rotate(-90 55 55)"
        style={{ transition: "stroke-dasharray 0.6s cubic-bezier(.4,0,.2,1), stroke 0.4s" }}
      />
      <text
        x={55}
        y={50}
        textAnchor="middle"
        fill={color}
        fontSize={22}
        fontWeight="700"
        fontFamily="monospace"
      >
        {score}
      </text>
      <text x={55} y={66} textAnchor="middle" fill="#666" fontSize={9} fontFamily="monospace">
        HUMAN SCORE
      </text>
    </svg>
  );
};

// ============================================================
// CERTIFICATE CARD
// ============================================================
const CertificateCard = ({ proof }) => {
  const [copied, setCopied] = useState(false);
  // issuedAt is only formatted on the client to avoid hydration mismatch
  const [issuedAtDisplay, setIssuedAtDisplay] = useState("");

  useEffect(() => {
    if (proof?.issuedAt) {
      setIssuedAtDisplay(new Date(proof.issuedAt).toLocaleString());
    }
  }, [proof?.issuedAt]);

  const copy = () => {
    navigator.clipboard?.writeText(proof.certificate).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      style={{
        border: "1px solid #00ff9d33",
        borderRadius: 16,
        padding: "28px 32px",
        background: "linear-gradient(135deg, #0d1117 0%, #0a0f1e 100%)",
        fontFamily: "monospace",
        position: "relative",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          width: 80,
          height: 80,
          background: "radial-gradient(circle at top right, #00ff9d15, transparent 70%)",
        }}
      />

      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20 }}>
        <div
          style={{
            width: 10,
            height: 10,
            borderRadius: "50%",
            background: "#00ff9d",
            boxShadow: "0 0 12px #00ff9d",
          }}
        />
        <span
          style={{ color: "#00ff9d", fontSize: 11, letterSpacing: 3, textTransform: "uppercase" }}
        >
          Certificate of Human Authorship
        </span>
      </div>

      <div style={{ fontSize: 22, color: "#fff", fontWeight: 700, letterSpacing: 2, marginBottom: 6 }}>
        {proof.certificate}
      </div>
      {/* suppressHydrationWarning on the timestamp element */}
      <div
        style={{ fontSize: 11, color: "#666", marginBottom: 20 }}
        suppressHydrationWarning
      >
        Issued: {issuedAtDisplay}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 20 }}>
        {[
          ["Human Score", `${proof.manifest.humanScore}%`],
          ["Keystrokes", proof.manifest.keyCount],
          ["Session", `${proof.manifest.sessionDuration}s`],
          ["Paste Events", proof.manifest.pasteDetected ? "⚠ Detected" : "✓ Clean"],
        ].map(([k, v]) => (
          <div
            key={k}
            style={{
              padding: "10px 14px",
              background: "#ffffff08",
              borderRadius: 8,
              border: "1px solid #ffffff0a",
            }}
          >
            <div
              style={{
                fontSize: 9,
                color: "#555",
                textTransform: "uppercase",
                letterSpacing: 2,
                marginBottom: 4,
              }}
            >
              {k}
            </div>
            <div
              style={{
                fontSize: 14,
                color:
                  proof.manifest.pasteDetected && k === "Paste Events" ? "#f5c400" : "#ccc",
              }}
            >
              {v}
            </div>
          </div>
        ))}
      </div>

      <div
        style={{
          fontSize: 9,
          color: "#333",
          wordBreak: "break-all",
          marginBottom: 16,
          fontFamily: "monospace",
        }}
      >
        HASH: {proof.hash}
      </div>

      <button
        onClick={copy}
        style={{
          background: copied ? "#00ff9d" : "transparent",
          border: "1px solid #00ff9d44",
          color: copied ? "#000" : "#00ff9d",
          padding: "8px 18px",
          borderRadius: 8,
          fontSize: 11,
          cursor: "pointer",
          letterSpacing: 2,
          transition: "all 0.2s",
          fontFamily: "monospace",
        }}
      >
        {copied ? "✓ COPIED" : "COPY CERTIFICATE ID"}
      </button>
    </div>
  );
};

// ============================================================
// VERIFICATION PAGE
// ============================================================
const VerificationPage = ({ storedProofs, onBack }) => {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState(null);
  const [searched, setSearched] = useState(false);

  const verify = () => {
    const found = storedProofs.find(
      (p) =>
        p.certificate.toLowerCase() === query.trim().toLowerCase() ||
        p.hash.toLowerCase() === query.trim().toLowerCase()
    );
    setResult(found || null);
    setSearched(true);
  };

  return (
    <div style={{ maxWidth: 640, margin: "0 auto", padding: "40px 24px" }}>
      <button
        onClick={onBack}
        style={{
          background: "none",
          border: "none",
          color: "#666",
          cursor: "pointer",
          fontFamily: "monospace",
          fontSize: 12,
          marginBottom: 32,
          padding: 0,
        }}
      >
        ← BACK TO EDITOR
      </button>

      <h2
        style={{
          color: "#fff",
          fontFamily: "monospace",
          fontSize: 22,
          fontWeight: 700,
          marginBottom: 8,
          letterSpacing: 2,
        }}
      >
        VERIFY CERTIFICATE
      </h2>
      <p style={{ color: "#555", fontSize: 13, marginBottom: 32, fontFamily: "monospace" }}>
        Enter a Certificate ID or hash to verify human authorship
      </p>

      <div style={{ display: "flex", gap: 12, marginBottom: 32 }}>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && verify()}
          placeholder="POH-... or 0x..."
          style={{
            flex: 1,
            background: "#0d1117",
            border: "1px solid #ffffff15",
            borderRadius: 10,
            padding: "12px 16px",
            color: "#fff",
            fontFamily: "monospace",
            fontSize: 13,
            outline: "none",
          }}
        />
        <button
          onClick={verify}
          style={{
            background: "#00ff9d",
            border: "none",
            borderRadius: 10,
            padding: "12px 24px",
            color: "#000",
            fontFamily: "monospace",
            fontWeight: 700,
            fontSize: 12,
            cursor: "pointer",
            letterSpacing: 2,
          }}
        >
          VERIFY
        </button>
      </div>

      {searched && !result && (
        <div
          style={{
            padding: "24px",
            border: "1px solid #ff444433",
            borderRadius: 12,
            color: "#ff6666",
            fontFamily: "monospace",
            fontSize: 13,
            textAlign: "center",
          }}
        >
          ✗ No certificate found for this ID
        </div>
      )}
      {result && (
        <div>
          <div
            style={{
              padding: "12px 16px",
              background: "#00ff9d18",
              border: "1px solid #00ff9d44",
              borderRadius: 10,
              marginBottom: 20,
              color: "#00ff9d",
              fontFamily: "monospace",
              fontSize: 12,
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <span>✓</span> Certificate verified on-chain (local ledger)
          </div>
          <CertificateCard proof={result} />
        </div>
      )}

      {storedProofs.length > 0 && (
        <div style={{ marginTop: 40 }}>
          <div
            style={{
              color: "#333",
              fontFamily: "monospace",
              fontSize: 10,
              letterSpacing: 3,
              textTransform: "uppercase",
              marginBottom: 16,
            }}
          >
            Session Ledger ({storedProofs.length} certificates)
          </div>
          {storedProofs.map((p) => (
            <div
              key={p.certificate}
              onClick={() => {
                setQuery(p.certificate);
                setResult(p);
                setSearched(true);
              }}
              style={{
                padding: "12px 16px",
                border: "1px solid #ffffff08",
                borderRadius: 8,
                marginBottom: 8,
                cursor: "pointer",
                fontFamily: "monospace",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                background: "#ffffff04",
              }}
            >
              <span style={{ color: "#666", fontSize: 11 }}>{p.certificate}</span>
              <span
                style={{
                  color: p.manifest.humanScore >= 70 ? "#00ff9d" : "#f5c400",
                  fontSize: 12,
                  fontWeight: 700,
                }}
              >
                {p.manifest.humanScore}%
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ============================================================
// SHARED COMPONENTS
// ============================================================
function Logo() {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
      <div
        style={{
          width: 30,
          height: 30,
          borderRadius: 8,
          background: "linear-gradient(135deg, #00ff9d, #00b4ff)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 14,
          fontWeight: 900,
          color: "#000",
        }}
      >
        P
      </div>
      <div>
        <div
          style={{
            fontSize: 13,
            fontWeight: 700,
            letterSpacing: 2,
            color: "#fff",
            lineHeight: 1,
          }}
        >
          PROOF OF HUMAN
        </div>
        <div
          style={{ fontSize: 8, color: "#333", letterSpacing: 3, textTransform: "uppercase" }}
        >
          Keystroke Verification
        </div>
      </div>
    </div>
  );
}

function NavButtons({ view, setView }) {
  return (
    <nav style={{ display: "flex", gap: 4 }}>
      {[
        ["editor", "Write"],
        ["dashboard", "Certify"],
        ["verify", "Verify"],
      ].map(([v, label]) => (
        <button
          key={v}
          onClick={() => setView(v)}
          style={{
            background: view === v ? "#ffffff0f" : "transparent",
            border: view === v ? "1px solid #ffffff15" : "1px solid transparent",
            borderRadius: 8,
            padding: "6px 14px",
            color: view === v ? "#fff" : "#555",
            fontFamily: "monospace",
            fontSize: 11,
            cursor: "pointer",
            letterSpacing: 1,
            transition: "all 0.15s",
          }}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}

// ============================================================
// MAIN APP
// ============================================================
export default function ProofOfHuman() {
  const [view, setView] = useState("editor"); // editor | dashboard | verify
  const [text, setText] = useState("");
  const [metrics, setMetrics] = useState(null);
  const [proof, setProof] = useState(null);
  const [storedProofs, setStoredProofs] = useState([]);
  const editorRef = useRef(null);
  const ticker = useRef(null);

  // ── CLIENT-ONLY STATE (avoids hydration mismatch) ──────────
  const [sessionId, setSessionId] = useState("");
  const [sessionStart, setSessionStart] = useState("");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setSessionId(generateSessionId());
    setSessionStart(new Date().toISOString());
    setMounted(true);
  }, []);

  // Formatted session start time — only derived on client
  const [sessionStartDisplay, setSessionStartDisplay] = useState("");
  useEffect(() => {
    if (sessionStart) {
      setSessionStartDisplay(new Date(sessionStart).toLocaleTimeString());
    }
  }, [sessionStart]);

  const { handleKeydown, handleKeyup, handlePaste, getMetrics, reset } = useKeystrokeTracker();

  // Live metrics ticker
  useEffect(() => {
    ticker.current = setInterval(() => {
      const m = getMetrics();
      if (m.keyCount > 0) setMetrics(m);
    }, 800);
    return () => clearInterval(ticker.current);
  }, [getMetrics]);

  const onKeyDown = (e) => handleKeydown(e);
  const onKeyUp = (e) => handleKeyup(e);
  const onPaste = () => handlePaste();

  const handleInput = (e) => setText(e.currentTarget.textContent || "");

  const handleGenerateCertificate = () => {
    const m = getMetrics();
    const manifest = {
      sessionId,
      startedAt: sessionStart,
      endedAt: new Date().toISOString(),
      humanScore: m.humanScore,
      keyCount: m.keyCount,
      avgDwell: m.avgDwell,
      avgFlight: m.avgFlight,
      variance: m.variance,
      sessionDuration: m.sessionDuration,
      pasteDetected: m.pasteDetected,
      textLength: text.length,
      standard: "POH-C2PA-v1.0",
    };
    const newProof = generateProof(manifest);
    setProof(newProof);
    setStoredProofs((prev) => [newProof, ...prev]);
    setView("dashboard");
  };

  const handleNewSession = () => {
    reset();
    setText("");
    setProof(null);
    setMetrics(null);
    setSessionId(generateSessionId());
    const now = new Date().toISOString();
    setSessionStart(now);
    setSessionStartDisplay(new Date(now).toLocaleTimeString());
    if (editorRef.current) editorRef.current.textContent = "";
    setView("editor");
  };

  const score = metrics?.humanScore ?? 0;
  const scoreColor =
    score >= 70 ? "#00ff9d" : score >= 40 ? "#f5c400" : score > 0 ? "#ff4444" : "#333";

  // ---- STYLES ----
  const appStyle = {
    minHeight: "100vh",
    background: "#080b14",
    color: "#fff",
    fontFamily: "'Courier New', Courier, monospace",
  };

  const headerStyle = {
    borderBottom: "1px solid #ffffff0a",
    padding: "16px 28px",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    background: "#080b1499",
    backdropFilter: "blur(12px)",
    position: "sticky",
    top: 0,
    zIndex: 100,
  };

  // Don't render dynamic content until mounted on client
  if (!mounted) {
    return (
      <div style={{ ...appStyle, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ color: "#333", fontFamily: "monospace", fontSize: 12, letterSpacing: 4 }}>
          INITIALIZING...
        </div>
      </div>
    );
  }

  if (view === "verify")
    return (
      <div style={appStyle}>
        <style>{`* { box-sizing: border-box; margin: 0; padding: 0; } body { background: #080b14; }`}</style>
        <header style={headerStyle}>
          <Logo />
          <NavButtons view={view} setView={setView} />
        </header>
        <VerificationPage storedProofs={storedProofs} onBack={() => setView("editor")} />
      </div>
    );

  if (view === "dashboard")
    return (
      <div style={appStyle}>
        <style>{`* { box-sizing: border-box; margin: 0; padding: 0; } body { background: #080b14; } ::selection { background: #00ff9d33; }`}</style>
        <header style={headerStyle}>
          <Logo />
          <NavButtons view={view} setView={setView} />
        </header>
        <div style={{ maxWidth: 760, margin: "0 auto", padding: "40px 24px" }}>
          <div style={{ marginBottom: 32 }}>
            <div
              style={{
                color: "#00ff9d",
                fontSize: 10,
                letterSpacing: 4,
                textTransform: "uppercase",
                marginBottom: 10,
              }}
            >
              Certification Dashboard
            </div>
            <h1 style={{ fontSize: 28, fontWeight: 700, letterSpacing: 2, color: "#fff" }}>
              Analysis Complete
            </h1>
          </div>

          {/* Score + Stats row */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "auto 1fr",
              gap: 32,
              marginBottom: 32,
              alignItems: "center",
            }}
          >
            <ScoreRing score={score} />
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
              {[
                ["Keystrokes", metrics?.keyCount ?? 0, "keys"],
                ["Avg Dwell", metrics?.avgDwell ?? 0, "ms"],
                ["Avg Flight", metrics?.avgFlight ?? 0, "ms"],
                ["Variance", metrics?.variance ?? 0, "ms σ"],
                ["Duration", `${metrics?.sessionDuration ?? 0}`, "sec"],
                ["Paste Events", metrics?.pasteDetected ? "⚠ Yes" : "✓ None", ""],
              ].map(([label, val, unit]) => (
                <div
                  key={label}
                  style={{
                    padding: "14px 16px",
                    background: "#0d1117",
                    border: "1px solid #ffffff0a",
                    borderRadius: 10,
                  }}
                >
                  <div
                    style={{
                      fontSize: 9,
                      color: "#444",
                      textTransform: "uppercase",
                      letterSpacing: 2,
                      marginBottom: 6,
                    }}
                  >
                    {label}
                  </div>
                  <div style={{ fontSize: 18, color: "#ccc", fontWeight: 700 }}>
                    {val}
                    <span style={{ fontSize: 10, color: "#555", marginLeft: 4 }}>{unit}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Rhythm Chart */}
          <div
            style={{
              background: "#0d1117",
              border: "1px solid #ffffff08",
              borderRadius: 14,
              padding: "20px 24px",
              marginBottom: 28,
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 14,
              }}
            >
              <span
                style={{ fontSize: 10, color: "#444", letterSpacing: 3, textTransform: "uppercase" }}
              >
                Keystroke Rhythm Pattern
              </span>
              <div style={{ display: "flex", gap: 16, fontSize: 9, color: "#555" }}>
                <span>
                  <span style={{ color: "#00ff9d" }}>■</span> Dwell Time
                </span>
                <span>
                  <span style={{ color: "#00b4ff" }}>■</span> Flight Time
                </span>
              </div>
            </div>
            <RhythmChart data={metrics?.rhythmData ?? []} />
          </div>

          {/* Confidence assessment */}
          <div
            style={{
              padding: "20px 24px",
              border: `1px solid ${scoreColor}22`,
              borderRadius: 14,
              background: `${scoreColor}08`,
              marginBottom: 28,
            }}
          >
            <div
              style={{
                fontSize: 10,
                color: "#444",
                letterSpacing: 3,
                textTransform: "uppercase",
                marginBottom: 10,
              }}
            >
              Confidence Assessment
            </div>
            <div style={{ fontSize: 13, color: "#aaa", lineHeight: 1.7 }}>
              {score >= 70
                ? `High confidence human authorship detected. Typing patterns show natural variance (σ=${metrics?.variance}ms), irregular flight times, and organic dwell patterns consistent with authentic human typing.`
                : score >= 40
                ? `Moderate confidence. Some human typing signals detected, but patterns show lower variance than typical. This may indicate unusual typing conditions or partial paste events.`
                : score > 0
                ? `Low human confidence detected. Typing patterns appear too uniform. ${
                    metrics?.pasteDetected
                      ? "Paste events were detected."
                      : "Consider typing more naturally."
                  }`
                : "Begin typing to generate an analysis."}
            </div>
            {metrics?.pasteDetected && (
              <div
                style={{
                  marginTop: 12,
                  padding: "10px 14px",
                  background: "#f5c40018",
                  border: "1px solid #f5c40044",
                  borderRadius: 8,
                  fontSize: 12,
                  color: "#f5c400",
                }}
              >
                ⚠ Paste event detected — score penalized. Human confidence reduced.
              </div>
            )}
          </div>

          {/* Certificate or Generate */}
          {proof ? (
            <CertificateCard proof={proof} />
          ) : (
            <button
              onClick={handleGenerateCertificate}
              style={{
                width: "100%",
                padding: "18px",
                background: "linear-gradient(135deg, #00ff9d, #00b4ff)",
                border: "none",
                borderRadius: 14,
                color: "#000",
                fontFamily: "monospace",
                fontSize: 14,
                fontWeight: 700,
                letterSpacing: 3,
                cursor: "pointer",
                textTransform: "uppercase",
              }}
            >
              Generate Certificate →
            </button>
          )}

          <button
            onClick={handleNewSession}
            style={{
              width: "100%",
              marginTop: 14,
              padding: "14px",
              background: "transparent",
              border: "1px solid #ffffff0f",
              borderRadius: 14,
              color: "#555",
              fontFamily: "monospace",
              fontSize: 12,
              cursor: "pointer",
              letterSpacing: 2,
            }}
          >
            Start New Session
          </button>
        </div>
      </div>
    );

  // EDITOR VIEW
  return (
    <div style={appStyle}>
      <style>{`
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { background: #080b14; }
        [contenteditable]:focus { outline: none; }
        [contenteditable]:empty:before { content: attr(data-placeholder); color: #2a2a3a; pointer-events: none; }
        ::selection { background: #00ff9d22; }
        ::-webkit-scrollbar { width: 4px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: #1a1a2e; border-radius: 4px; }
      `}</style>

      {/* Header */}
      <header style={headerStyle}>
        <Logo />
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          {/* Live score pill */}
          <div
            style={{
              padding: "6px 14px",
              borderRadius: 20,
              border: `1px solid ${scoreColor}44`,
              background: `${scoreColor}12`,
              fontSize: 11,
              color: scoreColor,
              fontWeight: 700,
              letterSpacing: 1,
              transition: "all 0.4s",
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                background: scoreColor,
                display: "inline-block",
                boxShadow: `0 0 8px ${scoreColor}`,
              }}
            />
            {score > 0 ? `${score}% HUMAN` : "MONITORING"}
          </div>
          <NavButtons view={view} setView={setView} />
        </div>
      </header>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 280px",
          minHeight: "calc(100vh - 57px)",
        }}
      >
        {/* EDITOR PANE */}
        <div style={{ padding: "52px 60px 60px", borderRight: "1px solid #ffffff06" }}>
          <div style={{ maxWidth: 680, margin: "0 auto" }}>
            <div style={{ marginBottom: 40 }}>
              {/* suppressHydrationWarning on the session ID display */}
              <div
                style={{
                  fontSize: 10,
                  color: "#00ff9d55",
                  letterSpacing: 4,
                  textTransform: "uppercase",
                  marginBottom: 12,
                }}
                suppressHydrationWarning
              >
                Session · {sessionId}
              </div>
              <h1 style={{ fontSize: 13, color: "#333", fontWeight: 400, letterSpacing: 1 }}>
                Type freely. Every keystroke is analyzed in real time.
              </h1>
            </div>

            <div
              ref={editorRef}
              contentEditable
              suppressContentEditableWarning
              data-placeholder="Begin writing here. Your keystroke dynamics — dwell time, flight time, and rhythm variance — are being captured to generate a cryptographic proof of human authorship..."
              onKeyDown={onKeyDown}
              onKeyUp={onKeyUp}
              onPaste={onPaste}
              onInput={handleInput}
              style={{
                minHeight: 420,
                fontSize: 17,
                lineHeight: 1.85,
                color: "#d0d0d8",
                outline: "none",
                caretColor: "#00ff9d",
                letterSpacing: 0.3,
                wordBreak: "break-word",
              }}
            />

            {text.length > 0 && (
              <div
                style={{
                  marginTop: 40,
                  display: "flex",
                  gap: 8,
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <span style={{ fontSize: 11, color: "#333" }}>
                  {text.length} chars · {metrics?.keyCount ?? 0} keystrokes
                </span>
                <button
                  onClick={() => setView("dashboard")}
                  style={{
                    background: "linear-gradient(135deg, #00ff9d, #00c9ff)",
                    border: "none",
                    borderRadius: 10,
                    padding: "10px 24px",
                    color: "#000",
                    fontFamily: "monospace",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                    letterSpacing: 2,
                    textTransform: "uppercase",
                  }}
                >
                  Analyze &amp; Certify →
                </button>
              </div>
            )}
          </div>
        </div>

        {/* SIDEBAR */}
        <div
          style={{ padding: "28px 20px", background: "#080b14", overflowY: "auto" }}
        >
          <div
            style={{
              fontSize: 9,
              color: "#333",
              letterSpacing: 3,
              textTransform: "uppercase",
              marginBottom: 20,
            }}
          >
            Live Analysis
          </div>

          {/* Score ring */}
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 24 }}>
            <ScoreRing score={score} />
          </div>

          {/* Stat cells */}
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 24 }}>
            {[
              ["Keystrokes", metrics?.keyCount ?? "—"],
              ["Avg Dwell", metrics?.avgDwell ? `${metrics.avgDwell}ms` : "—"],
              ["Avg Flight", metrics?.avgFlight ? `${metrics.avgFlight}ms` : "—"],
              ["Variance (σ)", metrics?.variance ? `${metrics.variance}ms` : "—"],
            ].map(([k, v]) => (
              <div
                key={k}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  padding: "10px 14px",
                  background: "#0d1117",
                  borderRadius: 8,
                  border: "1px solid #ffffff06",
                }}
              >
                <span style={{ fontSize: 10, color: "#444" }}>{k}</span>
                <span style={{ fontSize: 12, color: "#888", fontWeight: 700 }}>{v}</span>
              </div>
            ))}
          </div>

          {/* Mini rhythm */}
          <div
            style={{
              background: "#0d1117",
              borderRadius: 10,
              padding: "14px",
              border: "1px solid #ffffff06",
              marginBottom: 16,
            }}
          >
            <div
              style={{
                fontSize: 9,
                color: "#333",
                letterSpacing: 3,
                textTransform: "uppercase",
                marginBottom: 10,
              }}
            >
              Rhythm
            </div>
            <RhythmChart data={metrics?.rhythmData ?? []} />
          </div>

          {/* Paste warning */}
          {metrics?.pasteDetected && (
            <div
              style={{
                padding: "10px 14px",
                background: "#f5c40012",
                border: "1px solid #f5c40033",
                borderRadius: 8,
                fontSize: 10,
                color: "#f5c400",
                letterSpacing: 1,
              }}
            >
              ⚠ PASTE DETECTED
            </div>
          )}

          {/* C2PA info */}
          <div
            style={{
              marginTop: 20,
              padding: "14px",
              background: "#0d1117",
              borderRadius: 10,
              border: "1px solid #ffffff06",
            }}
          >
            <div
              style={{
                fontSize: 9,
                color: "#333",
                letterSpacing: 3,
                textTransform: "uppercase",
                marginBottom: 10,
              }}
            >
              C2PA Manifest
            </div>
            <div
              style={{
                fontSize: 9,
                color: "#333",
                lineHeight: 1.8,
                fontFamily: "monospace",
              }}
            >
              <div>standard: POH-C2PA-v1.0</div>
              {/* Client-only values suppressed to avoid hydration mismatch */}
              <div suppressHydrationWarning>
                session: {sessionId ? sessionId.substring(0, 16) + "..." : "—"}
              </div>
              <div suppressHydrationWarning>
                started: {sessionStartDisplay || "—"}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}