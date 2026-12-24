import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createAdaptiveBudget } from "../src/adaptive-budget.js";
import { useFrameBudget } from "../src/react/use-frame-budget.js";
import { useSlicedList } from "../src/react/use-sliced-list.js";
import { useSlicedTask } from "../src/react/use-sliced-task.js";
import { sliceMap } from "../src/slicers.js";

afterEach(() => {
  cleanup();
});

describe("yield-budget/react hooks", () => {
  it("useFrameBudget reacts to AdaptiveBudget updates", () => {
    const budget = createAdaptiveBudget({
      targetBudgetMs: 12,
      minBudgetMs: 4,
      observeLoAF: false,
    });

    function Probe() {
      const snapshot = useFrameBudget(budget);
      return <div data-testid="budget">{snapshot.currentBudgetMs}</div>;
    }

    render(<Probe />);
    expect(screen.getByTestId("budget").textContent).toBe("12");

    act(() => {
      budget.reportSliceDuration(30);
    });

    expect(Number(screen.getByTestId("budget").textContent)).toBeLessThan(12);
    budget.destroy();
  });

  it("useSlicedTask executes sliced work and reports status and data", async () => {
    function TaskDemo() {
      const task = useSlicedTask(async ({ signal, onProgress }, count: number) => {
        const input = Array.from({ length: count }, (_, i) => i + 1);
        return sliceMap(input, (n) => n * 10, { signal, onProgress, budgetMs: 4 });
      });

      return (
        <div>
          <button onClick={() => void task.run(20)}>Run</button>
          <span data-testid="status">{task.status}</span>
          <span data-testid="len">{task.data?.length ?? 0}</span>
        </div>
      );
    }

    render(<TaskDemo />);
    expect(screen.getByTestId("status").textContent).toBe("idle");

    act(() => {
      screen.getByText("Run").click();
    });

    await waitFor(() => {
      expect(screen.getByTestId("status").textContent).toBe("success");
    });

    expect(screen.getByTestId("len").textContent).toBe("20");
  });

  it("useSlicedList filters, transforms, and updates cleanly when deps change", async () => {
    const dataset = [
      { id: 1, name: "Alpha Widget" },
      { id: 2, name: "Beta Gauge" },
      { id: 3, name: "Alpha Sensor" },
    ];

    function ListDemo({ query }: { query: string }) {
      const { result, isPending } = useSlicedList(dataset, {
        filter: (item) => item.name.toLowerCase().includes(query.toLowerCase()),
        map: (item) => item.name,
        sort: (a, b) => a.localeCompare(b),
        deps: [query],
        budgetMs: 4,
      });

      return (
        <div>
          <span data-testid="pending">{String(isPending)}</span>
          <span data-testid="items">{result.join(",")}</span>
        </div>
      );
    }

    const { rerender } = render(<ListDemo query="alpha" />);

    await waitFor(() => {
      expect(screen.getByTestId("pending").textContent).toBe("false");
    });
    expect(screen.getByTestId("items").textContent).toBe("Alpha Sensor,Alpha Widget");

    rerender(<ListDemo query="beta" />);

    await waitFor(() => {
      expect(screen.getByTestId("items").textContent).toBe("Beta Gauge");
    });
  });
});
