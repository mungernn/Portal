import type { Request, Response } from "express";
import ExcelJS from "exceljs";
import { asyncHandler } from "../middleware/asyncHandler";
import { taxChangeRows, taxChangeSummary } from "../services/taxChangeReport.service";

const wardOf = (req: Request) => (typeof req.query.ward === "string" ? req.query.ward : undefined);
const LABEL = { increased: "Increased", reduced: "Reduced", unchanged: "Unchanged", no_old_figure: "No old figure" } as const;

/** GET /admin/reports/tax-change?ward= - holdings whose annual tax went up / down vs the imported (old system) data. */
export const getTaxChange = asyncHandler(async (req: Request, res: Response) => {
  res.json(await taxChangeSummary(wardOf(req)));
});

/** GET /admin/reports/tax-change.xlsx?ward= - summary, ward-wise and every holding. */
export const exportTaxChange = asyncHandler(async (req: Request, res: Response) => {
  const ward = wardOf(req);
  const [summary, { rows }] = await Promise.all([taxChangeSummary(ward), taxChangeRows(ward)]);
  const wb = new ExcelJS.Workbook();
  const money = "#,##0.00";

  const s = wb.addWorksheet("Summary");
  s.addRow([
    `Annual tax now vs the old system's data (imported tax history, latest period up to ${summary.lastYear})${ward ? ` - ward ${ward}` : ""}`,
  ]).font = { bold: true };
  s.addRow([]);
  s.addRow(["", "Holdings", "Old annual tax (Rs)", "Annual tax now (Rs)", "Change (Rs)"]).font = { bold: true };
  for (const k of ["increased", "reduced", "unchanged", "no_old_figure"] as const) {
    const b = summary.total[k];
    s.addRow([LABEL[k], b.holdings, k === "no_old_figure" ? null : b.oldTax, b.newTax, k === "no_old_figure" ? null : b.change]);
  }
  s.addRow(["All holdings", summary.holdings]).font = { bold: true };
  s.columns = [{ width: 18 }, { width: 11 }, { width: 20 }, { width: 20 }, { width: 16 }];
  for (const c of [3, 4, 5]) s.getColumn(c).numFmt = money;

  const w = wb.addWorksheet("Ward-wise", { views: [{ state: "frozen", ySplit: 1 }] });
  w.columns = [
    { header: "Ward", key: "ward", width: 7 },
    { header: "Increased (holdings)", key: "inc_n", width: 12 },
    { header: "Increase (Rs)", key: "inc_v", width: 15 },
    { header: "Reduced (holdings)", key: "red_n", width: 12 },
    { header: "Reduction (Rs)", key: "red_v", width: 15 },
    { header: "Unchanged", key: "same", width: 11 },
    { header: "No old figure", key: "none", width: 11 },
    { header: "Net change (Rs)", key: "net", width: 15 },
  ];
  w.getRow(1).font = { bold: true };
  for (const x of summary.wards)
    w.addRow({
      ward: x.ward,
      inc_n: x.increased.holdings,
      inc_v: x.increased.change,
      red_n: x.reduced.holdings,
      red_v: x.reduced.change,
      same: x.unchanged.holdings,
      none: x.no_old_figure.holdings,
      net: x.increased.change + x.reduced.change,
    });
  for (const k of ["inc_v", "red_v", "net"]) w.getColumn(k).numFmt = money;

  const h = wb.addWorksheet("Holdings", { views: [{ state: "frozen", ySplit: 1 }] });
  h.columns = [
    { header: "Holding No", key: "holding_no", width: 16 },
    { header: "Old Holding No", key: "old_holding_no", width: 16 },
    { header: "Owner", key: "owner_name", width: 26 },
    { header: "Ward", key: "ward", width: 7 },
    { header: "Old period", key: "old_period", width: 14 },
    { header: "Old ARV (Rs)", key: "old_arv", width: 13 },
    { header: "Old annual tax (Rs)", key: "old_tax", width: 15 },
    { header: "ARV now (Rs)", key: "new_arv", width: 13 },
    { header: "Annual tax now (Rs)", key: "new_tax", width: 15 },
    { header: "Change (Rs)", key: "change", width: 13 },
    { header: "Change %", key: "pct", width: 10 },
    { header: "Result", key: "result", width: 14 },
    { header: "Tax exempt", key: "exempt", width: 10 },
    { header: "Usage types now", key: "usage_types", width: 60 },
  ];
  h.getRow(1).font = { bold: true };
  h.autoFilter = { from: "A1", to: "N1" };
  for (const r of rows)
    h.addRow({
      ...r,
      pct: r.change !== null && r.old_tax ? r.change / r.old_tax : null,
      result: LABEL[r.direction],
      exempt: r.exempt ? "Yes" : "",
    });
  for (const k of ["old_arv", "old_tax", "new_arv", "new_tax", "change"]) h.getColumn(k).numFmt = money;
  h.getColumn("pct").numFmt = "0.0%";

  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="tax-change-vs-old-data${ward ? `-ward-${ward}` : ""}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});
