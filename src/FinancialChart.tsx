import { useEffect, useRef, useState } from "react";
import * as echarts from "echarts";
import { saveBytes } from "./services/exports.ts";
import { formatIls } from "./domain/money.ts";
import { locales, type Language } from "./locales.ts";
import { notifyToast } from "./ui/Feedback.tsx";

export type ChartSeries = { name: string; values: bigint[]; color?: string };
type Mode = "bar" | "line" | "area" | "pie" | "stack";

const copy = {
  fr: {
    bar: "Histogramme",
    line: "Courbe",
    area: "Cumul de la période",
    pie: "Anneau",
    stack: "Flux empilés",
    png: "Exporter PNG",
    pngSaved: "Graphique PNG enregistré.",
    full: "Plein écran",
    invalid:
      "Les valeurs négatives ne peuvent pas être représentées en anneau. Choisissez un autre graphique.",
    error: "Export impossible. Choisissez un nouveau nom de fichier.",
    type: "Graphique",
  },
  en: {
    bar: "Bars",
    line: "Line",
    area: "Period cumulative flow",
    pie: "Doughnut",
    stack: "Stacked flows",
    png: "Export PNG",
    pngSaved: "PNG chart exported.",
    full: "Fullscreen",
    invalid: "Negative values cannot be shown in a doughnut. Choose another chart.",
    error: "Export failed. Choose a new file name.",
    type: "Chart",
  },
  he: {
    bar: "עמודות",
    line: "עקומה",
    area: "מצטבר בתקופה",
    pie: "טבעת",
    stack: "תזרים מוערם",
    png: "ייצוא PNG",
    pngSaved: "התרשים נשמר כ־PNG.",
    full: "מסך מלא",
    invalid: "לא ניתן להציג ערכים שליליים בטבעת. בחרו תרשים אחר.",
    error: "הייצוא נכשל. בחרו שם קובץ חדש.",
    type: "תרשים",
  },
};

export function FinancialChart({
  id,
  title,
  labels,
  series,
  language,
  temporal = false,
  onSelect,
  stacked = false,
}: {
  id: string;
  title: string;
  labels: string[];
  series: ChartSeries[];
  language: Language;
  temporal?: boolean;
  stacked?: boolean;
  onSelect?: (index: number, seriesIndex: number) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | undefined>(undefined);
  const [mode, setMode] = useState<Mode>(() => {
    const stored = localStorage.getItem(`chart.${id}`);
    return ["bar", "line", "area", "pie", "stack"].includes(stored ?? "")
      ? (stored as Mode)
      : "bar";
  });
  const [pieSeries, setPieSeries] = useState(Math.min(1, Math.max(0, series.length - 1)));
  const [theme, setTheme] = useState(document.documentElement.dataset.theme);
  const [error, setError] = useState("");

  const words = copy[language];
  const actualMode =
    mode === "stack" && !stacked ? "bar" : mode === "area" && !temporal ? "line" : mode;
  const chosen = Math.max(0, Math.min(pieSeries, series.length - 1));
  const invalid = actualMode === "pie" && series[chosen]?.values.some((v) => v < 0n);

  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(document.documentElement.dataset.theme));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!host.current || invalid || !series.length) return;
    const instance = echarts.init(host.current, theme === "dark" ? "dark" : undefined, {
      renderer: "canvas",
    });
    chart.current = instance;
    const datasets = series.map((s) => {
      let sum = 0n;
      return {
        ...s,
        values: s.values.map((v) => (actualMode === "area" ? (sum += v) : v)),
      };
    });
    const textColor = getComputedStyle(host.current).getPropertyValue("--text").trim() || "#182b34";
    const option = {
      backgroundColor: "transparent",
      animation: false,
      color: series.map((s) => s.color ?? "#087f78"),
      textStyle: { fontFamily: "Segoe UI, Arial, sans-serif", color: textColor },
      legend: { type: "scroll", top: 0, textStyle: { color: textColor } },
      tooltip: {
        trigger: actualMode === "pie" ? "item" : "axis",
        renderMode: "richText",
        formatter: (raw: unknown) => {
          const list = Array.isArray(raw) ? raw : [raw];
          return list
            .map((item) => {
              const p = item as { dataIndex?: number; seriesIndex?: number };
              const index = p.dataIndex ?? 0;
              const seriesIndex = actualMode === "pie" ? chosen : (p.seriesIndex ?? 0);
              return `${labels[index] ?? ""}\n${datasets[seriesIndex]?.name ?? ""}: ${formatIls(datasets[seriesIndex]?.values[index] ?? 0n, locales[language])}`;
            })
            .join("\n");
        },
      },
      grid: { top: 48, left: 70, right: 24, bottom: labels.length > 8 ? 85 : 45 },
      xAxis:
        actualMode === "pie"
          ? undefined
          : { type: "category", data: labels, axisLabel: { color: textColor, hideOverlap: true } },
      yAxis:
        actualMode === "pie"
          ? undefined
          : { type: "value", axisLabel: { color: textColor }, splitLine: { lineStyle: { opacity: 0.12 } } },
      dataZoom:
        actualMode !== "pie" && labels.length > 8
          ? [{ type: "slider", bottom: 8 }, { type: "inside" }]
          : [],
      series:
        actualMode === "pie"
          ? [
              {
                name: series[chosen]?.name,
                type: "pie",
                radius: ["42%", "70%"],
                stillShowZeroSum: false,
                data: (series[chosen]?.values ?? []).map((v, i) => ({
                  name: labels[i],
                  value: Number(v) / 1000000,
                })),
                label: { color: textColor },
              },
            ]
          : datasets.map((s) => ({
              name: s.name,
              type: actualMode === "bar" || actualMode === "stack" ? "bar" : "line",
              stack: actualMode === "stack" ? "flows" : undefined,
              areaStyle: actualMode === "area" ? {} : undefined,
              smooth: false,
              emphasis: { focus: "series" },
              data: s.values.map((v) => Number(v) / 1000000),
            })),
    };
    instance.setOption(option as echarts.EChartsOption);
    instance.on("click", (event) => {
      if (typeof event.dataIndex === "number") {
        onSelect?.(event.dataIndex, actualMode === "pie" ? chosen : (event.seriesIndex ?? 0));
      }
    });
    const resize = new ResizeObserver(() => instance.resize());
    resize.observe(host.current);
    return () => {
      resize.disconnect();
      instance.dispose();
      chart.current = undefined;
    };
  }, [labels, series, theme, actualMode, chosen, invalid, language, onSelect]);

  return (
    <section className="surface financial-chart" ref={container}>
      <div className="chart-controls no-print">
        <label>
          {words.type}
          <select
            value={mode}
            onChange={(e) => {
              const value = e.target.value as Mode;
              setMode(value);
              localStorage.setItem(`chart.${id}`, value);
            }}
          >
            {(["bar", "line", "pie", ...(stacked ? ["stack"] : []), ...(temporal ? ["area"] : [])] as Mode[]).map(
              (value) => (
                <option key={value} value={value}>
                  {words[value]}
                </option>
              ),
            )}
          </select>
        </label>
        {actualMode === "pie" && series.length > 1 && (
          <select
            aria-label={title}
            value={chosen}
            onChange={(e) => setPieSeries(Number(e.target.value))}
          >
            {series.map((s, i) => (
              <option key={s.name} value={i}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          disabled={Boolean(invalid)}
          onClick={() => {
            setError("");
            const data = chart.current?.getDataURL({
              type: "png",
              pixelRatio: 2,
              backgroundColor: theme === "dark" ? "#1a282e" : "#ffffff",
            });
            if (!data) return;
            void saveBytes(
              "graphique.png",
              Uint8Array.from(atob(data.split(",")[1]), (c) => c.charCodeAt(0)),
            )
              .then((saved) => {
                if (saved) notifyToast(words.pngSaved, "success");
              })
              .catch(() => setError(words.error));
          }}
        >
          {words.png}
        </button>
        <button
          type="button"
          onClick={() => {
            void container.current?.requestFullscreen().catch(() => setError(words.error));
          }}
        >
          {words.full}
        </button>
      </div>
      {invalid ? (
        <p role="status">{words.invalid}</p>
      ) : (
        <div className="chart-host" ref={host} role="img" aria-label={title} />
      )}
      <p className="chart-title">{title} · ILS</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export default FinancialChart;
