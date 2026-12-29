import { getAdminToken } from "./admin-auth";

const API_BASE_URL = process.env.NEXT_PUBLIC_PROPERTY_TAX_API_URL || "http://localhost:4000/api/v1";

export interface Bucket {
  holdings: number;
  oldTax: number;
  newTax: number;
  change: number;
}
type Direction = "increased" | "reduced" | "unchanged" | "no_old_figure";
export interface TaxChangeRow {
  holding_no: string;
  old_holding_no: string | null;
  owner_name: string;
  ward: string | null;
  usage_types: string | null;
  old_period: string | null;
  old_tax: number | null;
  new_tax: number;
  change: number | null;
  direction: Direction;
}
export interface TaxChangeSummary {
  lastYear: string;
  holdings: number;
  total: Record<Direction, Bucket>;
  wards: ({ ward: string } & Record<Direction, Bucket>)[];
  biggestIncreases: TaxChangeRow[];
  biggestReductions: TaxChangeRow[];
}

const headers = () => {
  const token = getAdminToken();
  if (!token) throw new Error("Not logged in - please log in again.");
  return { Authorization: `Bearer ${token}` };
};

export async function fetchTaxChange(ward: string): Promise<TaxChangeSummary> {
  const res = await fetch(`${API_BASE_URL}/admin/reports/tax-change${ward ? `?ward=${encodeURIComponent(ward)}` : ""}`, {
    headers: headers(),
  });
  if (!res.ok) throw new Error("Could not load the report.");
  return res.json();
}

export async function downloadTaxChange(ward: string): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/admin/reports/tax-change.xlsx${ward ? `?ward=${encodeURIComponent(ward)}` : ""}`, {
    headers: headers(),
  });
  if (!res.ok) throw new Error("Could not download the Excel file.");
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = `tax-change-vs-old-data${ward ? `-ward-${ward}` : ""}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
