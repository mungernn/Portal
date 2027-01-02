"use client";

import { fetchTransfers } from "@/lib/receipt-transfer-api";
import { fetchUsageReviewCounts } from "@/lib/usage-review-api";
import { fetchRequests as fetchGisRequests } from "@/lib/gis-mapping-api";
import { fetchCorrections } from "@/lib/pre2011-arv-api";
import { getAdminToken } from "@/lib/admin-auth";
import { fetchPropertySurveyCounts } from "@/lib/operator-api";
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Users,
  FileClock,
  FileWarning,
  LayoutGrid,
  ShoppingBag,
  Store,
  BarChart3,
  Award,
  Archive,
  Download,
  XCircle,
  ShieldCheck,
  Trash2,
  RefreshCw,
  Upload,
  MapPin,
  Map as MapIcon,
  ClipboardCheck,
  UserCheck,
  ClipboardList,
  Receipt,
  CalendarClock,
  RotateCcw,
  AlertTriangle,
  List,
  Flag,
  Home,
  FileText,
  Printer,
  Landmark,
  FileSpreadsheet,
  CalendarDays,
  History,
  Trees,
  Flame,
  Building2,
  Globe,
} from "lucide-react";
import { AdminHeader } from "@/components/admin-header";
import { MapSectionDashboard } from "@/components/building-permit/map-section-dashboard";
import { fetchBookings } from "@/lib/community-hall-api";
import { AgencyOperatorDashboard } from "@/components/agency/agency-operator-dashboard";
import { Pre2011ArvCard } from "@/components/admin/pre2011-arv-card";
import { DashboardGroup } from "@/components/admin/dashboard-group";
import { DashboardSummaryWidget } from "@/components/dashboard-summary-widget";
import { MutationPendingSummary } from "@/components/admin/mutation-pending-summary";
import { useAdminGuard } from "@/lib/use-admin-guard";
import {
  fetchChangeRequests,
  fetchDiscrepancyRequests,
  fetchSolidWasteRequestsToApprove,
  fetchDashboardSummaryAdmin,
  fetchDashboardHoldingsAdmin,
  fetchDashboardPropertyChangesAdmin,
  fetchDashboardShopsAdmin,
  fetchDashboardShopApplicationsAdmin,
  fetchDashboardTradeLicenseApplicationsAdmin,
  fetchDashboardTradeLicensesIssuedAdmin,
  fetchInstrumentCounts,
} from "@/lib/admin-api";
import { fetchShopAgreementRequests, fetchRentalApplications } from "@/lib/admin-shop-api";
import { fetchTradeLicenseApplications } from "@/lib/admin-trade-license-api";
import { ADMIN_ROLE_LABELS } from "@/lib/admin-auth";
import { fetchKycPending } from "@/lib/staff-kyc-api";
import { fetchSettlementPendingCount } from "@/lib/historical-payment-api";
import { fetchResolutionsWaiting } from "@/lib/holding-import-api";
import { fetchAlreadyRegisteredCount, fetchSurveyProgress, type SurveyProgressCounts } from "@/lib/survey-field-api";
import { fetchMigMyCount, setMigOperatorLogin } from "@/lib/mig-records-api";
import { fetchTlPrintCount, fetchTlRemovalCount } from "@/lib/tl-notice-api";
import { fetchCollectionIssueCounts } from "@/lib/collection-issue-api";
import { ProgressReportCard } from "@/components/admin/progress-report-card";
import { SurveyorPendingButtons } from "@/components/survey/surveyor-pending-buttons";
import { fetchSurveyorCounts } from "@/lib/survey-capture-api";
import { fetchPendingCount as fetchNewHoldingPending, type PendingCount as NewHoldingPending } from "@/lib/new-holding-api";

export default function AdminDashboardPage() {
  const admin = useAdminGuard();
  const [myStagePendingCount, setMyStagePendingCount] = useState<number | null>(null);
  const [myDiscrepancyPendingCount, setMyDiscrepancyPendingCount] = useState<number | null>(null);
  const [solidWastePendingCount, setSolidWastePendingCount] = useState<number | null>(null);
  const [migPending, setMigPending] = useState<number | null>(null);
  // Payment reconciliation waiting: for the Project Manager (pending), the City Manager (verified by the PM), the Team Leader (both).
  const [reconWaiting, setReconWaiting] = useState<number | null>(null);
  const [tlRemovals, setTlRemovals] = useState<number | null>(null);
  const [tlPrint, setTlPrint] = useState<{ toPrint: number; secondNotices: number; legalActionDue: number } | null>(null);
  const [ciCounts, setCiCounts] = useState<{ open: number; notice_issued: number; removals: number } | null>(null);
  const [hallApplications, setHallApplications] = useState<number | null>(null);
  const [myShopStagePendingCount, setMyShopStagePendingCount] = useState<number | null>(null);
  const [myRentalAppPendingCount, setMyRentalAppPendingCount] = useState<number | null>(null);
  const [myTradeLicensePendingCount, setMyTradeLicensePendingCount] = useState<number | null>(null);
  const [newHoldingPending, setNewHoldingPending] = useState<NewHoldingPending | null>(null);
  const [kycPending, setKycPending] = useState<number | null>(null);
  // Property Survey Worklist: holdings for the Tax Surveyor to survey (his wards) / surveys waiting for the Tax Daroga.
  const [surveyWorklistPending, setSurveyWorklistPending] = useState<number | null>(null);
  const [oldMigToSurvey, setOldMigToSurvey] = useState<number | null>(null);
  // Pre-2011 ARV corrections waiting for the Municipal Commissioner (lights the Property Records group).
  const [arvCorrectionPending, setArvCorrectionPending] = useState<number | null>(null);
  // Usage type reviews waiting for this login (Tax Daroga / City Manager).
  const [usageReviewPending, setUsageReviewPending] = useState<number | null>(null);
  // Parcel / building mappings waiting for the Assistant Architect.
  const [gisPending, setGisPending] = useState<number | null>(null);
  // Receipt transfers waiting for the Municipal Commissioner.
  const [receiptTransferPending, setReceiptTransferPending] = useState<number | null>(null);
  const [historicalPending, setHistoricalPending] = useState<number | null>(null);
  const [resolutionsWaiting, setResolutionsWaiting] = useState<number | null>(null);
  const [alreadyRegisteredPending, setAlreadyRegisteredPending] = useState<number | null>(null);
  const [surveyProgress, setSurveyProgress] = useState<SurveyProgressCounts | null>(null);

  useEffect(() => {
    // The Agency Operator has its own small dashboard and none of these desks.
    if (!admin || ["agency_operator", "garden_counter", "crematorium_counter", "crematorium_prabhari", "community_hall_prabhari"].includes(admin.role)) return;
    fetchChangeRequests({ status: "pending", myStage: true })
      .then((r) => setMyStagePendingCount(r.requests.length))
      .catch(() => setMyStagePendingCount(null));
    fetchDiscrepancyRequests({ status: "pending", myStage: true })
      .then((r) => setMyDiscrepancyPendingCount(r.requests.length))
      .catch(() => setMyDiscrepancyPendingCount(null));
    // Solid waste user types waiting with this Tax Daroga / City Manager.
    // Community hall applications waiting for the Commissioner's approval.
    if (admin.role === "commissioner") {
      fetchBookings({ status: "applied" })
        .then((r) => setHallApplications(r.counts.applied))
        .catch(() => setHallApplications(null));
    }
    if (["tax_daroga", "city_manager", "commissioner", "deputy_commissioner"].includes(admin.role)) {
      fetchCollectionIssueCounts()
        .then(setCiCounts)
        .catch(() => setCiCounts(null));
    }
    // Trade licence notices to print (second notices are generated here as soon as a served first notice's 14 days are over).
    if (["tax_collector", "stall_prabhari", "city_manager"].includes(admin.role)) {
      fetchTlPrintCount()
        .then(setTlPrint)
        .catch(() => setTlPrint(null));
    }
    if (admin.role === "deputy_commissioner") {
      fetchTlRemovalCount()
        .then(setTlRemovals)
        .catch(() => setTlRemovals(null));
    }
    if (["agency_project_manager", "agency_team_leader", "tax_daroga"].includes(admin.role)) {
      fetchInstrumentCounts()
        .then((c) =>
          setReconWaiting(admin.role === "agency_project_manager" ? c.pending : admin.role === "city_manager" ? c.pmVerified : c.pending + c.pmVerified),
        )
        .catch(() => setReconWaiting(null));
    }
    if (["tax_daroga", "city_manager", "commissioner", "deputy_commissioner"].includes(admin.role)) {
      setMigOperatorLogin(false);
      fetchMigMyCount()
        .then((r) => setMigPending(r.pending))
        .catch(() => setMigPending(null));
    }
    if (admin.role === "tax_daroga" || admin.role === "city_manager") {
      fetchSolidWasteRequestsToApprove()
        .then((r) => setSolidWastePendingCount(r.length))
        .catch(() => setSolidWastePendingCount(null));
    }
    fetchShopAgreementRequests({ status: "pending", myStage: true })
      .then((r) => setMyShopStagePendingCount(r.requests.length))
      .catch(() => setMyShopStagePendingCount(null));
    fetchRentalApplications({ status: "pending", myStage: true })
      .then((r) => setMyRentalAppPendingCount(r.applications.length))
      .catch(() => setMyRentalAppPendingCount(null));
    fetchTradeLicenseApplications({ status: "pending", myStage: true })
      .then((r) => setMyTradeLicensePendingCount(r.applications.length))
      .catch(() => setMyTradeLicensePendingCount(null));
    if (["tax_daroga", "city_manager", "deputy_commissioner", "commissioner"].includes(admin.role)) {
      fetchResolutionsWaiting()
        .then((w) => setResolutionsWaiting(w.total))
        .catch(() => setResolutionsWaiting(null));
    }
    if (["commissioner", "deputy_commissioner", "city_manager", "tax_daroga"].includes(admin.role)) {
      fetchSurveyProgress()
        .then((r) => setSurveyProgress(r.totals))
        .catch(() => setSurveyProgress(null));
    }
    if (admin.role === "tax_daroga") {
      fetchAlreadyRegisteredCount()
        .then((r) => setAlreadyRegisteredPending(r.pending))
        .catch(() => setAlreadyRegisteredPending(null));
    }
    if (admin.role === "city_manager") {
      fetchSettlementPendingCount()
        .then(setHistoricalPending)
        .catch(() => setHistoricalPending(null));
    }
    if (admin.role === "tax_daroga" || admin.role === "city_manager") {
      fetchUsageReviewCounts()
        .then((r) => setUsageReviewPending((admin.role === "tax_daroga" ? r.pendingTd : r.pendingCm) || null))
        .catch(() => setUsageReviewPending(null));
    }
    if (admin.role === "assistant_architect") {
      fetchGisRequests("pending", "", 1)
        .then((r) => setGisPending(r.pending))
        .catch(() => setGisPending(null));
    }
    if (admin.role === "commissioner") {
      fetchTransfers("pending")
        .then((r) => setReceiptTransferPending(r.pending))
        .catch(() => setReceiptTransferPending(null));
    }
    if (admin.role === "commissioner") {
      fetchCorrections("pending")
        .then((r) => setArvCorrectionPending(r.pending))
        .catch(() => setArvCorrectionPending(null));
    }
    if (admin.role === "tax_surveyor" || admin.role === "mig_surveyor") {
      fetchSurveyorCounts()
        .then((c) => setOldMigToSurvey(c.oldMigToSurvey))
        .catch(() => setOldMigToSurvey(null));
    }
    if (admin.role === "tax_surveyor" || admin.role === "tax_daroga") {
      fetchPropertySurveyCounts(getAdminToken())
        .then((c) => setSurveyWorklistPending(admin.role === "tax_surveyor" ? c.toSurvey : c.withTaxDaroga))
        .catch(() => setSurveyWorklistPending(null));
    }
    if (["tax_daroga", "city_manager", "deputy_commissioner"].includes(admin.role)) {
      fetchKycPending()
        .then(setKycPending)
        .catch(() => setKycPending(null));
    }
    if (["tax_daroga", "tax_surveyor", "mutation_nodal_clerk", "deputy_commissioner", "commissioner", "city_manager"].includes(admin.role)) {
      fetchNewHoldingPending()
        .then(setNewHoldingPending)
        .catch(() => setNewHoldingPending(null));
    }
  }, [admin]);

  if (!admin) {
    return <div className="flex min-h-screen items-center justify-center text-sm text-slate-400">Loading…</div>;
  }

  // The private agency's counter login: only its own cards (see components/agency/agency-operator-dashboard.tsx).
  if (admin.role === "agency_operator") return <AgencyOperatorDashboard admin={admin} />;
  // Garden Counter: the ticket counter is its only screen.
  if (admin.role === "garden_counter") return <GardenCounterRedirect />;
  // Crematorium and community hall staff: their own screen is all they use.
  if (admin.role === "crematorium_counter") return <OpenScreen href="/admin/crematorium-counter" label="the crematorium counter" />;
  if (admin.role === "crematorium_prabhari") return <OpenScreen href="/admin/crematorium" label="the crematorium" />;
  if (admin.role === "community_hall_prabhari") return <OpenScreen href="/admin/community-halls" label="the community hall bookings" />;
  // Map Section Nodal Clerk: building plan permits only.
  if (admin.role === "map_section_nodal_clerk") return <MapSectionDashboard admin={admin} />;

  // The Stall Prabhari (also the Trade Licence Nodal) is scoped to the
  // shop/rental and trade licence workflows - not the general
  // property-tax tooling.
  const isStallPrabhari = admin.role === "stall_prabhari";
  const isAtps = admin.role === "assistant_town_planning_supervisor";
  const isAssistantArchitect = admin.role === "assistant_architect";
  // ATPS and Assistant Architect are GIS-only roles - restricted from
  // every group (property/shop/trade license) the same way, not just
  // a few cards within each, unlike Stall Prabhari/Trade License
  // Nodal who still see some cards in their own area.
  const isGisOnlyRole = isAtps || isAssistantArchitect;
  const isAgencyRole = admin.role === "agency_team_leader" || admin.role === "agency_project_manager";
  const isRestrictedRole = isStallPrabhari || isGisOnlyRole || admin.role === "je_mechanical" || admin.role === "ae_mechanical" || admin.role === "establishment_clerk" || admin.role === "abhilekh_prabhari" || admin.role === "tax_surveyor" || admin.role === "tax_collector" || isAgencyRole;
  // Roles whose whole job is one narrow task (streetlight mechanical
  // engineers, the Establishment Clerk, the Tax Surveyor, the Tax
  // Collector) - shouldn't see property/shop/trade-license sections
  // at all, unlike the broader isRestrictedRole exclusions above
  // (which still let e.g. Stall Prabhari see the shop section
  // they're actually part of the approval chain for). Tax Surveyor
  // and Tax Collector still see their own dedicated cards below -
  // those are gated on the role directly, not on this exclusion.
  const isNarrowlyScopedRole = admin.role === "je_mechanical" || admin.role === "ae_mechanical" || admin.role === "establishment_clerk" || admin.role === "abhilekh_prabhari" || admin.role === "tax_surveyor" || admin.role === "tax_collector" || isAgencyRole;
  const canApproveShopPublication = admin.role === "stall_prabhari" || admin.role === "city_manager" || admin.role === "deputy_commissioner";
  const canApproveDemandActions = admin.role === "stall_prabhari" || admin.role === "city_manager";
  const isCommissioner = admin.role === "commissioner";

  // Pre-computed per-card visibility so each grouped section's heading
  // can be hidden entirely when none of its cards apply to this role,
  // rather than showing an empty section.
  const isMutationChainRole = admin.role === "tax_daroga" || admin.role === "mutation_nodal_clerk" || admin.role === "deputy_commissioner" || isCommissioner;
  // The Tax Surveyor gives the field report on mutations assigned to him (migration 140); the City Manager approves
  // changes of use and is the last desk for every mutation (Tax Daroga -> ... -> City Manager).
  const showMutationApprovals = isMutationChainRole || admin.role === "tax_surveyor" || admin.role === "city_manager";
  const showCancellationRequests = !isRestrictedRole;
  const showBulkDemandNotices = !isRestrictedRole;
  const showAllPropertyChanges = isCommissioner;
  const showRenumberHolding = isCommissioner;
  const showHoldingImportReview = ["tax_daroga", "city_manager", "deputy_commissioner", "commissioner"].includes(admin.role);
  const showMigratedHoldingsAssign = admin.role === "deputy_commissioner" || admin.role === "city_manager";
  const showMigratedHoldingsSurveyor = admin.role === "tax_daroga";
  const showMigratedHoldingsMySurveys = admin.role === "tax_surveyor";
  const showInitiateSurvey = admin.role === "tax_surveyor";
  const showTaxCollectorPage = admin.role === "tax_collector";
  const showReportPropertyDiscrepancy = admin.role === "tax_collector";
  const showMyDiscrepancyReports = admin.role === "tax_collector";
  const showAgencyReports = ["agency_project_manager", "commissioner", "deputy_commissioner", "city_manager", "tax_daroga", "tax_collector"].includes(admin.role);
  const showAgencyNotices = admin.role === "agency_team_leader";
  const showDuesReport = ["agency_team_leader", "agency_project_manager", "tax_daroga", "city_manager", "deputy_commissioner", "commissioner"].includes(admin.role);
  const showBulkReceipts = ["tax_daroga", "commissioner", "deputy_commissioner", "city_manager"].includes(admin.role);
  // (The agency's Project Manager / Team Leader find it in their Monitoring group.)
  const showInstrumentReconciliation = ["tax_daroga", "commissioner", "deputy_commissioner", "city_manager"].includes(admin.role);
  const showUnsurveyedHouseEntry = admin.role === "tax_collector";
  // Old Records (MIG) approvals: Tax Daroga / City Manager act at their step (red when records wait), Commissioner / DMC see all.
  const showMigApprovals = ["tax_daroga", "city_manager", "commissioner", "deputy_commissioner"].includes(admin.role);
  const migDesk = admin.role === "tax_daroga" || admin.role === "city_manager";
  // Old Records (MIG): field staff add details; City Manager and DMC view.
  const showOldRecords = ["tax_collector", "tax_surveyor", "tax_daroga", "commissioner", "city_manager", "deputy_commissioner"].includes(admin.role);
  const showNoticeReceivingUpload = admin.role === "tax_collector";
  const showUnsurveyedHouses = ["tax_collector", "tax_daroga", "city_manager", "deputy_commissioner", "commissioner"].includes(admin.role);
  const showNoticeReceivingCopies = showUnsurveyedHouses;
  const DISCREPANCY_CHAIN_ROLES = ["tax_surveyor", "tax_daroga", "city_manager", "deputy_commissioner", "commissioner"];
  const showPropertyDiscrepancyRequests = DISCREPANCY_CHAIN_ROLES.includes(admin.role);
  const showResurveyFlags = admin.role === "tax_daroga" || admin.role === "commissioner";
  const showSolidWasteApprovals = admin.role === "tax_daroga" || admin.role === "city_manager";
  // Collection staff identity documents (KYC): Tax Daroga uploads, City Manager + DMC review, Commissioner views, staff see own.
  const isKycStaff = ["tax_collector", "agency_team_leader", "agency_project_manager"].includes(admin.role);
  const showStaffKyc = isKycStaff || ["tax_daroga", "city_manager", "deputy_commissioner", "commissioner"].includes(admin.role);
  // Old part payments on old holdings, settled year by year (Tax Daroga enters, City Manager approves).
  const showHistoricalPayments = ["tax_daroga", "city_manager", "deputy_commissioner", "commissioner"].includes(admin.role);
  const showSurveyorAssignments = ["tax_daroga", "city_manager", "deputy_commissioner", "commissioner"].includes(admin.role);
  const showCollectionIssues = ["tax_daroga", "commissioner", "city_manager", "deputy_commissioner"].includes(admin.role);
  // Red: open issues waiting for a notice (City Manager / Tax Daroga issue it); receiving-copy removals waiting for the DMC.
  const ciDesk =
    admin.role === "city_manager" || admin.role === "tax_daroga"
      ? (ciCounts?.open ?? null)
      : admin.role === "deputy_commissioner"
        ? (ciCounts?.removals ?? null)
        : null;
  const showTaxCollectorAssignments = isCommissioner;
  const showDisputedHoldings = admin.role === "tax_daroga" || admin.role === "city_manager" || admin.role === "commissioner";
  const showRevertAuditTrail = isCommissioner;
  const showPublicDocuments = isCommissioner;
  const showManageLogins = isCommissioner;
  const showEmployeeDatabaseEntry = admin.role === "establishment_clerk";
  const showEmployeeDatabaseList = admin.role === "establishment_clerk";
  const showEmployeeDatabaseVerify = admin.role === "city_manager";
  const showEmployeeDatabaseProgress = isCommissioner;
  const showMutationApplications = isMutationChainRole || admin.role === "city_manager";
  const showNewHoldingRequests = showMutationApplications || admin.role === "tax_surveyor";
  const actsOnNewHolding = ["tax_daroga", "tax_surveyor", "deputy_commissioner", "commissioner"].includes(admin.role);
  const newHoldingWaiting = newHoldingPending ? newHoldingPending.mine : null;
  const showKhatianUpload = admin.role === "abhilekh_prabhari";
  const showKhatianReview = ["deputy_commissioner", "commissioner", "city_manager"].includes(admin.role);
  const showTlSurvey = admin.role === "tax_collector";
  const showTlNotices = ["tax_collector", "city_manager", "deputy_commissioner", "commissioner", "stall_prabhari"].includes(admin.role);
  const isStreetlightReporterRole =
    admin.role === "tax_daroga" || admin.role === "tax_surveyor" || admin.role === "tax_collector" || admin.role === "stall_prabhari" ||
    admin.role === "commissioner" || admin.role === "deputy_commissioner" || admin.role === "city_manager";
  const showStreetlightReports =
    admin.role === "commissioner" || admin.role === "deputy_commissioner" || admin.role === "city_manager";
  const showPropertyWiseReport = ["commissioner", "deputy_commissioner", "city_manager", "tax_daroga"].includes(admin.role);
  // The agency Team Leader / Project Manager see these two in their own card group.
  const showAgencyPropertyReports = isAgencyRole;
  const showCollectedHoldings = ["agency_team_leader", "agency_project_manager", "tax_daroga", "city_manager", "deputy_commissioner", "commissioner"].includes(admin.role);
  const propertyGroupVisible =
    showMutationApprovals || showCancellationRequests || showBulkDemandNotices || showAllPropertyChanges || showRenumberHolding ||
    showMigratedHoldingsAssign || showMigratedHoldingsSurveyor || showMigratedHoldingsMySurveys || showInitiateSurvey || showTaxCollectorPage ||
    showAgencyReports || showAgencyNotices || showReportPropertyDiscrepancy || showMyDiscrepancyReports || showUnsurveyedHouseEntry || showNoticeReceivingUpload || showUnsurveyedHouses || showNoticeReceivingCopies || showPropertyDiscrepancyRequests || showResurveyFlags || showCollectionIssues || showSolidWasteApprovals || showTaxCollectorAssignments || showRevertAuditTrail ||
    showPropertyWiseReport || showDisputedHoldings || showHoldingImportReview || showBulkReceipts || showInstrumentReconciliation ||
    showAgencyPropertyReports || showCollectedHoldings || showDuesReport || showSurveyorAssignments || showStaffKyc || showHistoricalPayments;

  const showShopAgreementApprovals = !isGisOnlyRole && !isNarrowlyScopedRole;
  const showShopRentalApplications = !isGisOnlyRole && !isNarrowlyScopedRole;
  const showShopRentalPreferences = !isGisOnlyRole && !isNarrowlyScopedRole;
  const showShopRateReport = !isGisOnlyRole && !isNarrowlyScopedRole;
  const showShopsPendingPublication = canApproveShopPublication;
  const showShopEditApprovals = canApproveShopPublication;
  // Shop agreements are approved directly by the Municipal Commissioner (the Stall Prabhari sees what is waiting).
  const showShopAgreementDocumentRequests = admin.role === "commissioner" || admin.role === "stall_prabhari";
  const showDemandReceiptActions = canApproveDemandActions;
  const showBulkUploadShops = isCommissioner;
  const showManageShops = isCommissioner;
  const showShopInspection = admin.role === "city_manager" || admin.role === "deputy_commissioner";
  const showShopWiseReport = admin.role === "commissioner" || admin.role === "city_manager";
  const showShopFlags = isStallPrabhari;
  const showShopAgreementDocuments = ["commissioner", "city_manager", "deputy_commissioner", "stall_prabhari"].includes(admin.role);
  const shopGroupVisible =
    showShopAgreementDocuments ||
    showShopAgreementApprovals ||
    showShopRentalApplications ||
    showShopRentalPreferences ||
    showShopRateReport ||
    showShopsPendingPublication ||
    showShopEditApprovals ||
    showDemandReceiptActions ||
    showShopInspection ||
    showShopWiseReport ||
    showShopFlags ||
    showShopAgreementDocumentRequests ||
    showBulkUploadShops ||
    showManageShops;

  // The Stall Prabhari is also the Trade Licence Nodal.
  const showTradeLicenseApplications = !isGisOnlyRole && !isNarrowlyScopedRole;
  const showTradeLicenseReporting = !isGisOnlyRole && !isNarrowlyScopedRole;
  const tradeLicenseGroupVisible = showTradeLicenseApplications || showTradeLicenseReporting;

  const showOperators = !isRestrictedRole;
  const showDocumentArchive = !isRestrictedRole;
  const showAttendanceReport = isCommissioner;
  const showAssignCoordinates = isAtps || isCommissioner;
  const showGisMap = isAtps || isAssistantArchitect || isCommissioner;
  // Building plan permits: the Map Section Nodal Clerk works them (own dashboard); these roles can view them.
  const showBuildingMapApproval = isAssistantArchitect || isAtps || isCommissioner || admin.role === "deputy_commissioner" || admin.role === "city_manager";
  // Who's Who: City Manager verifies, Deputy Commissioner (DMC) publishes, Commissioner views.
  const showWhosWho = admin.role === "city_manager" || admin.role === "deputy_commissioner" || isCommissioner;
  const showGardens = ["commissioner", "deputy_commissioner", "city_manager"].includes(admin.role);
  const miscGroupVisible = showGardens || showPublicDocuments || showRevertAuditTrail || showOperators || showManageLogins || showDocumentArchive || showAttendanceReport || showAssignCoordinates || showGisMap || showBuildingMapApproval || showWhosWho;
  const employeeDatabaseGroupVisible = showEmployeeDatabaseEntry || showEmployeeDatabaseList || showEmployeeDatabaseVerify || showEmployeeDatabaseProgress;
  const streetlightGroupVisible = isStreetlightReporterRole;

  const groupHeadingClass = "mb-4 mt-10 text-lg font-semibold text-slate-800 first:mt-0";
  const cardClass = "flex flex-col rounded-xl border border-slate-200 bg-white p-6 transition-shadow hover:shadow-md";
  const iconWrapClass = "mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 text-nnm-blue";
  // A request waiting at this admin's own desk is easy to miss among a
  // full grid of cards - turning the card red (not just its count) is
  // the explicit reminder, for exactly the handful of cards below that
  // report a "waiting on your desk" count.
  const pendingCardClass = "flex flex-col rounded-xl border-2 border-red-300 bg-red-50 p-6 transition-shadow hover:shadow-md";
  const pendingIconWrapClass = "mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-600";
  function deskCardClass(pendingCount: number | null): string {
    return pendingCount && pendingCount > 0 ? pendingCardClass : cardClass;
  }
  function deskIconWrapClass(pendingCount: number | null): string {
    return pendingCount && pendingCount > 0 ? pendingIconWrapClass : iconWrapClass;
  }

  // The MIG Surveyor only surveys old (MIG) holdings, in any ward: just that work on the dashboard.
  if (admin.role === "mig_surveyor") {
    return (
      <div className="min-h-screen bg-slate-50">
        <AdminHeader admin={admin} />
        <main className="mx-auto max-w-5xl px-6 py-10">
          <h1 className="mb-1 text-2xl font-semibold text-slate-900">Welcome, {admin.displayName}</h1>
          <p className="mb-8 text-sm text-slate-500">Signed in as {ADMIN_ROLE_LABELS[admin.role]}.</p>
          <SurveyorPendingButtons oldMig={oldMigToSurvey} />
          <ProgressReportCard role={admin.role} />
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <Link href="/admin/old-records" className={deskCardClass(oldMigToSurvey)}>
              <span className={deskIconWrapClass(oldMigToSurvey)}>
                <ClipboardList className="h-6 w-6" strokeWidth={1.8} />
              </span>
              <h3 className="mb-1.5 text-base font-semibold text-slate-900">
                Old Records (MIG) - Survey
                {oldMigToSurvey ? <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs text-white">{oldMigToSurvey}</span> : null}
              </h3>
              <p className="text-sm text-slate-500">Find the approved old records of any ward, survey the holding and add its full details.</p>
            </Link>
            <Link href="/admin/my-discrepancy-reports" className={cardClass}>
              <span className={iconWrapClass}>
                <ClipboardCheck className="h-6 w-6" strokeWidth={1.8} />
              </span>
              <h3 className="mb-1.5 text-base font-semibold text-slate-900">My MIG Entries</h3>
              <p className="text-sm text-slate-500">The details you entered and where each one is - correct and resubmit any sent back to you.</p>
            </Link>
            <Link href="/admin/ward-holdings-list" className={cardClass}>
              <span className={iconWrapClass}>
                <ClipboardList className="h-6 w-6" strokeWidth={1.8} />
              </span>
              <h3 className="mb-1.5 text-base font-semibold text-slate-900">Ward Holdings List</h3>
              <p className="text-sm text-slate-500">Print or download every registered holding of your ward, by locality - mark where each is and cover a whole area in one visit.</p>
            </Link>
            <Link href="/admin/already-registered" className={cardClass}>
              <span className={iconWrapClass}>
                <ClipboardCheck className="h-6 w-6" strokeWidth={1.8} />
              </span>
              <h3 className="mb-1.5 text-base font-semibold text-slate-900">My &quot;Already Registered&quot; Reports</h3>
              <p className="text-sm text-slate-500">Old records you marked as already registered, and the Tax Daroga&apos;s decision on each.</p>
            </Link>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader admin={admin} />

      <main className="mx-auto max-w-5xl px-6 py-10">
        <h1 className="mb-1 text-2xl font-semibold text-slate-900">Welcome, {admin.displayName}</h1>
        <p className="mb-8 text-sm text-slate-500">Signed in as {ADMIN_ROLE_LABELS[admin.role]}.</p>
        {admin.role === "tax_surveyor" && <SurveyorPendingButtons worklist={surveyWorklistPending} oldMig={oldMigToSurvey} />}

        <ProgressReportCard role={admin.role} />
        {surveyProgress && (
          <Link
            href="/admin/survey-status"
            className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-5 py-3 text-sm hover:border-red-400"
          >
            <span>
              <span className="font-semibold text-slate-900">Survey Status</span>
              <span className="ml-2 text-slate-600">
                worklist and old MIG holdings - pending with each surveyor, the counter operator, Tax Daroga, City Manager and DMC
              </span>
            </span>
            <span className="text-xs font-semibold text-nnm-blue">Open →</span>
          </Link>
        )}
        {surveyProgress && (
          <Link
            href="/admin/survey-progress"
            className="mb-6 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm hover:border-nnm-blue"
          >
            <span className="font-semibold text-slate-900">MIG survey entries pending</span>
            <span>
              Tax Daroga <b className="text-amber-700">{surveyProgress.withTaxDaroga}</b>
            </span>
            <span>
              City Manager (final) <b className="text-amber-700">{surveyProgress.withCityManager}</b>
            </span>
            <span>
              Sent back <b className="text-red-700">{surveyProgress.sentBack}</b>
            </span>
            <span>
              Not yet entered <b>{surveyProgress.toEnter + surveyProgress.notSubmitted}</b>
            </span>
            <span>
              Finalized <b className="text-green-700">{surveyProgress.finalized}</b>
            </span>
            <span className="ml-auto text-xs font-semibold text-nnm-blue">Ward-wise →</span>
          </Link>
        )}

        {(isMutationChainRole || admin.role === "city_manager") && <MutationPendingSummary highlight={admin.role} />}

        {!isAgencyRole && admin.role !== "abhilekh_prabhari" && (
          <DashboardSummaryWidget
            fetchSummary={fetchDashboardSummaryAdmin}
            fetchHoldings={fetchDashboardHoldingsAdmin}
            fetchPropertyChanges={fetchDashboardPropertyChangesAdmin}
            fetchShops={fetchDashboardShopsAdmin}
            fetchShopApplications={fetchDashboardShopApplicationsAdmin}
            fetchTradeLicenseApplications={fetchDashboardTradeLicenseApplicationsAdmin}
            fetchTradeLicensesIssued={fetchDashboardTradeLicensesIssuedAdmin}
            visibleTabs={isStallPrabhari ? ["shops", "shopApplications", "tradeLicenseApplications", "tradeLicensesIssued"] : undefined}
          />
        )}

        {(showKhatianUpload || showKhatianReview) && (
          <>
            <h2 className={groupHeadingClass}>Land Records (Khatian)</h2>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {showKhatianUpload && (
                <Link href="/admin/khatian-upload" className={cardClass}>
                  <span className={iconWrapClass}>
                    <FileText className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">Khatian Upload</h3>
                  <p className="text-sm text-slate-500">Upload scanned khatian PDFs by ward, survey sheet and part, and see the DMC&apos;s review.</p>
                </Link>
              )}
              {(showKhatianReview || showKhatianUpload) && (
                <Link href="/admin/khatian-review" className={cardClass}>
                  <span className={iconWrapClass}>
                    <FileText className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">{admin.role === "deputy_commissioner" ? "Khatian Review" : "Khatian Records"}</h3>
                  <p className="text-sm text-slate-500">
                    {admin.role === "deputy_commissioner" ? "Review uploaded khatians - approve, or return with remarks." : "All uploaded khatians, ward-wise, with review status."}
                  </p>
                </Link>
              )}
            </div>
          </>
        )}

        {isAgencyRole && (
          <>
            <h2 className={groupHeadingClass}>Monitoring</h2>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              <DashboardGroup
                id="agency-monitoring"
                title="Monitoring"
                description="Discrepancy reports, new holding requests, MIG holdings, trade licence applications, notices and payment reconciliation - with their status."
                icon={<ClipboardCheck className="h-6 w-6" strokeWidth={1.8} />}
                highlight={(reconWaiting ?? 0) > 0}
              >
                <Link href="/admin/instrument-reconciliation" className={deskCardClass(reconWaiting)}>
                  <span className={deskIconWrapClass(reconWaiting)}>
                    <Landmark className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">
                    Payment Reconciliation{reconWaiting ? <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs text-white">{reconWaiting}</span> : null}
                  </h3>
                  <p className="text-sm text-slate-500">
                    {admin.role === "agency_project_manager"
                      ? "Collections of every mode (cash, card, UPI, online banking, cheque, DD, treasury) waiting for you to verify the bank credit."
                      : "Collections of every mode still to be reconciled (Project Manager, then City Manager)."}
                  </p>
                </Link>
                {admin.role === "agency_project_manager" && (
                  <>
                    <Link href="/admin/bulk-receipts" className={deskCardClass(null)}>
                      <span className={deskIconWrapClass(null)}>
                        <Printer className="h-6 w-6" strokeWidth={1.8} />
                      </span>
                      <h3 className="mb-1.5 text-base font-semibold text-slate-900">Bulk Receipt Print</h3>
                      <p className="text-sm text-slate-500">Print the receipts of a day, collector-wise.</p>
                    </Link>
                    <Link href="/admin/agency-notices" className={deskCardClass(null)}>
                      <span className={deskIconWrapClass(null)}>
                        <Printer className="h-6 w-6" strokeWidth={1.8} />
                      </span>
                      <h3 className="mb-1.5 text-base font-semibold text-slate-900">Bulk Demand Notice Print</h3>
                      <p className="text-sm text-slate-500">Print the demand notices of all holdings with dues pending in a ward, as 1-2 PDF files.</p>
                    </Link>
                  </>
                )}
                <Link href="/admin/receipt-search" className={deskCardClass(null)}>
                  <span className={deskIconWrapClass(null)}>
                    <Receipt className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">Receipt Search</h3>
                  <p className="text-sm text-slate-500">Find any receipt by its receipt number and view or print it.</p>
                </Link>
                {[
                  ["/admin/property-discrepancy-requests", "Property Discrepancies", "Every discrepancy reported and where it is in the approval chain.", AlertTriangle],
                  ["/admin/new-holding-requests", "New Holding Requests", "Public requests for new holdings and their status.", Home],
                  ["/admin/mig-records", "Old Records (MIG)", "Old holdings at each step - operator, Tax Daroga, City Manager, field entry - with counts.", ClipboardList],
                  ["/admin/trade-license-requests", "Trade Licence Applications", "Applications and their status (ID numbers masked).", FileText],
                  ["/admin/collection-issues", "Collection Issue Notices", "Collection issues reported, notices issued and their status.", FileWarning],
                  ["/admin/tl-notices", "Trade Licence Notices", "Trade licence notices issued, receiving copies and their status.", FileWarning],
                  ["/admin/notice-reports", "Demand Notice Reports", "Demand notices generated, served and outstanding.", FileWarning],
                ].map(([href, title, text, Icon]) => {
                  const I = Icon as typeof Home;
                  return (
                    <Link key={href as string} href={href as string} className={cardClass}>
                      <span className={iconWrapClass}>
                        <I className="h-6 w-6" strokeWidth={1.8} />
                      </span>
                      <h3 className="mb-1.5 text-base font-semibold text-slate-900">{title as string}</h3>
                      <p className="text-sm text-slate-500">{text as string}</p>
                    </Link>
                  );
                })}
              </DashboardGroup>
            </div>
          </>
        )}

        {showTlNotices && (
          <>
            <h2 className={groupHeadingClass}>Trade Licence Field Check</h2>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              <DashboardGroup id="tl-field" title="Trade Licence Field Check" description="Business visits, notice printing, and the notices issued with their status." icon={<ClipboardCheck className="h-6 w-6" strokeWidth={1.8} />} highlight={(tlRemovals ?? 0) > 0 || (tlPrint?.toPrint ?? 0) > 0}>
                {showTlSurvey && (
                  <Link href="/admin/tl-survey" className={cardClass}>
                    <span className={iconWrapClass}>
                      <ClipboardCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Trade Licence Check</h3>
                    <p className="text-sm text-slate-500">Record a business visit - licence photo if it has one, otherwise a 14-day notice is generated.</p>
                  </Link>
                )}
                {(showTlSurvey || admin.role === "stall_prabhari" || admin.role === "city_manager") && (
                  <Link href="/admin/tl-notices-print" className={deskCardClass(tlPrint?.toPrint ?? null)}>
                    <span className={deskIconWrapClass(tlPrint?.toPrint ?? null)}>
                      <Printer className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Print Trade Licence Notices</h3>
                    <p className="text-sm text-slate-500">
                      {tlPrint?.toPrint
                        ? `${tlPrint.toPrint} notice(s) to print${tlPrint.secondNotices ? `, incl. ${tlPrint.secondNotices} automatic second notice(s)` : ""}.`
                        : showTlSurvey
                          ? "End-of-day printing of today's notices and automatic second notices, for signature."
                          : admin.role === "city_manager"
                            ? "Print the Tax Collectors' notices and automatic second notices - signed by you."
                            : "Print the Tax Collectors' notices and automatic second notices - put up for the City Manager's signature."}
                      {tlPrint?.legalActionDue ? ` ${tlPrint.legalActionDue} business(es) due for legal action.` : ""}
                    </p>
                  </Link>
                )}
                <Link href="/admin/tl-notices" className={deskCardClass(tlRemovals)}>
                  <span className={deskIconWrapClass(tlRemovals)}>
                    <FileText className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">{showTlSurvey ? "My Trade Licence Visits" : "Trade Licence Notices"}</h3>
                  <p className="text-sm text-slate-500">
                    {tlRemovals
                      ? `${tlRemovals} receiving cop${tlRemovals === 1 ? "y" : "ies"} - removal waiting for your approval.`
                      : "Businesses checked, notice status (1st, 2nd, legal action due), receiving copies and licences obtained after notice."}
                  </p>
                </Link>
              </DashboardGroup>
            </div>
          </>
        )}

        {propertyGroupVisible && (
          <>
            <h2 className={groupHeadingClass}>Property Tax</h2>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {showTaxCollectorPage && (
                <Link href="/admin/tax-collector" className={cardClass}>
                  <span className={iconWrapClass}>
                    <Receipt className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">Tax Collection</h3>
                  <p className="text-sm text-slate-500">Search a holding, view pendency, collect tax, issue a receipt.</p>
                </Link>
              )}

              {["commissioner", "deputy_commissioner", "city_manager", "tax_daroga"].includes(admin.role) && (
                <Link href="/admin/user-charge-mapping" className={cardClass}>
                  <span className={iconWrapClass}>
                    <Trash2 className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">User Charge - Bulk Category Change</h3>
                  <p className="text-sm text-slate-500">
                    Move all holdings of an old user type to a new category at once, and re-issue demand notices at the new user charge rates.
                  </p>
                </Link>
              )}
              {["commissioner", "deputy_commissioner", "city_manager", "tax_daroga"].includes(admin.role) && (
                <Link href="/admin/prev-year-basis" className={cardClass}>
                  <span className={iconWrapClass}>
                    <Receipt className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">Previous-Year Tax Figures</h3>
                  <p className="text-sm text-slate-500">
                    {admin.role === "tax_daroga"
                      ? "For a holding, compare imported and present survey figures for unpaid previous years, and choose which one the demand uses."
                      : "For a holding, see the imported and present survey figures for unpaid previous years and which one is charged."}
                  </p>
                </Link>
              )}
              {["tax_daroga", "city_manager", "commissioner", "deputy_commissioner"].includes(admin.role) && (
                <Link href="/admin/tax-change-report" className={cardClass}>
                  <span className={iconWrapClass}>
                    <Receipt className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">Tax Now vs Old Data</h3>
                  <p className="text-sm text-slate-500">How many holdings&apos; annual tax went up or down against the imported old data, and by how much.</p>
                </Link>
              )}
              {["tax_daroga", "city_manager", "commissioner", "deputy_commissioner"].includes(admin.role) && (
                <Link href="/admin/usage-reviews" className={deskCardClass(usageReviewPending)}>
                  <span className={deskIconWrapClass(usageReviewPending)}>
                    <Receipt className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">
                    Usage Type Review
                    {usageReviewPending ? <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs text-white">{usageReviewPending}</span> : null}
                  </h3>
                  <p className="text-sm text-slate-500">
                    {admin.role === "tax_daroga"
                      ? "Floors whose usage type may have to change under the revised types - approve, choose another type or no change."
                      : admin.role === "city_manager"
                        ? "Final approval of usage type changes approved by the Tax Daroga; the tax is then recalculated."
                        : "Usage type changes under the revised types: Tax Daroga, then City Manager."}
                  </p>
                </Link>
              )}
              {["commissioner", "deputy_commissioner", "city_manager", "tax_daroga"].includes(admin.role) && (
                <Link href="/admin/receipt-transfers" className={deskCardClass(admin.role === "commissioner" ? receiptTransferPending : null)}>
                  <span className={deskIconWrapClass(admin.role === "commissioner" ? receiptTransferPending : null)}>
                    <Receipt className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">
                    Receipt Transfer
                    {admin.role === "commissioner" && receiptTransferPending ? (
                      <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs text-white">{receiptTransferPending}</span>
                    ) : null}
                  </h3>
                  <p className="text-sm text-slate-500">
                    {admin.role === "tax_daroga"
                      ? "Payment taken against a wrong holding number: move the same receipt to the correct holding."
                      : admin.role === "commissioner"
                        ? "Approve moving a receipt taken against a wrong holding number to the correct holding."
                        : "Receipts moved from a wrongly entered holding to the correct one."}
                  </p>
                </Link>
              )}
              {["commissioner", "deputy_commissioner", "city_manager", "tax_daroga"].includes(admin.role) && (
                <Link href="/admin/receipt-search" className={cardClass}>
                  <span className={iconWrapClass}>
                    <Receipt className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">Receipt Search</h3>
                  <p className="text-sm text-slate-500">Find any receipt by its receipt number - old or new, property tax or shop rent - and view or print it.</p>
                </Link>
              )}
              {showHistoricalPayments && (
                <Link href="/admin/historical-payments" className={deskCardClass(historicalPending)}>
                  <span className={deskIconWrapClass(historicalPending)}>
                    <History className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">
                    Historical Part Payments
                    {historicalPending ? <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs text-white">{historicalPending}</span> : null}
                  </h3>
                  <p className="text-sm text-slate-500">
                    Old holdings paid in parts over the years: record the old payments and settle them year by year from the earliest pending year.
                  </p>
                </Link>
              )}

              {(admin.role === "tax_daroga" || admin.role === "commissioner") && (
                <Link href="/admin/payment-date-corrections" className={cardClass}>
                  <span className={iconWrapClass}>
                    <CalendarClock className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">Payment Corrections</h3>
                  <p className="text-sm text-slate-500">
                    {admin.role === "tax_daroga"
                      ? "Receipts with a wrong date, or without the year paid for: send the correction for the Commissioner's approval."
                      : "Approve corrections of recorded payments - a wrong date, or the year paid for - asked for by the Tax Daroga."}
                  </p>
                </Link>
              )}

              {showHistoricalPayments && (
                <Link href="/admin/old-tax-receipts" className={cardClass}>
                  <span className={iconWrapClass}>
                    <Receipt className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">Old Tax Bills</h3>
                  <p className="text-sm text-slate-500">
                    {admin.role === "tax_daroga"
                      ? "Tax paid earlier on a bill never entered here: enter the bill (number, date, years, then ARV, amount) and settle those years."
                      : "Old tax bills entered by the Tax Daroga - bills paid earlier that settled years on a holding."}
                  </p>
                </Link>
              )}

              <DashboardGroup id="mutation" title="Mutation" description="Mutation approvals, online mutation applications and new holding requests." icon={<FileClock className="h-6 w-6" strokeWidth={1.8} />} highlight={(myStagePendingCount ?? 0) > 0 || (actsOnNewHolding && (newHoldingWaiting ?? 0) > 0)}>
                {showMutationApprovals && (
                  <Link href="/admin/change-requests" className={deskCardClass(myStagePendingCount)}>
                    <span className={deskIconWrapClass(myStagePendingCount)}>
                      <FileClock className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">{admin.role === "tax_surveyor" ? "Mutation Field Reports" : "Mutation Approvals"}</h3>
                    <p className="text-sm text-slate-500">
                      {myStagePendingCount === null
                        ? admin.role === "tax_surveyor"
                          ? "Mutations assigned to you for a field report."
                          : "Review property change requests waiting on your desk."
                        : `${myStagePendingCount} request${myStagePendingCount === 1 ? "" : "s"} currently waiting on your desk.`}
                    </p>
                  </Link>
                )}
                {showMutationApplications && (
                  <Link href="/admin/mutation-applications" className={cardClass}>
                    <span className={iconWrapClass}>
                      <FileText className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Online Mutation Applications</h3>
                    <p className="text-sm text-slate-500">Applications from the public window, their documents and progress; holdings to be identified.</p>
                  </Link>
                )}
                {showNewHoldingRequests && (
                  <Link href="/admin/new-holding-requests" className={actsOnNewHolding ? deskCardClass(newHoldingWaiting) : cardClass}>
                    <span className={actsOnNewHolding ? deskIconWrapClass(newHoldingWaiting) : iconWrapClass}>
                      <Home className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">New Holding Requests</h3>
                    <p className="text-sm text-slate-500">
                      {newHoldingWaiting === null || !actsOnNewHolding
                        ? "Public requests for properties never assessed: demand register no., field report, comments, approval - the MMC- holding is created."
                        : `${newHoldingWaiting} request${newHoldingWaiting === 1 ? "" : "s"} waiting on your desk.`}
                    </p>
                  </Link>
                )}
              </DashboardGroup>

              <DashboardGroup id="collection" title="Collection" description="Field collection receipts, payment reconciliation, collection &amp; field reports, collection issues and holdings collected on a day." icon={<Landmark className="h-6 w-6" strokeWidth={1.8} />} highlight={(showCollectionIssues && (ciDesk ?? 0) > 0) || (showInstrumentReconciliation && (reconWaiting ?? 0) > 0)}>
                {showBulkReceipts && (
                  <Link href="/admin/bulk-receipts" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Printer className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Field Collection Receipts</h3>
                    <p className="text-sm text-slate-500">Print a day&apos;s receipts Tax Collector-wise, to stamp and hand over.</p>
                  </Link>
                )}
                {showInstrumentReconciliation && (
                  <Link href="/admin/instrument-reconciliation" className={deskCardClass(reconWaiting)}>
                    <span className={deskIconWrapClass(reconWaiting)}>
                      <Landmark className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">
                      Payment Reconciliation{reconWaiting ? <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs text-white">{reconWaiting}</span> : null}
                    </h3>
                    <p className="text-sm text-slate-500">Reconcile card, UPI, online banking, cheque and DD collections with the bank credit, or mark them bounced.</p>
                  </Link>
                )}
                {showAgencyReports && (
                  <Link href="/admin/agency-reports" className={cardClass}>
                    <span className={iconWrapClass}>
                      <BarChart3 className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Collection & Field Reports</h3>
                    <p className="text-sm text-slate-500">Collection, notice distribution, resurvey flags, new houses and collection issues - by ward and collector, daily to annual.</p>
                  </Link>
                )}
                {showCollectionIssues && (
                  <Link href="/admin/collection-issues" className={deskCardClass(ciDesk)}>
                    <span className={deskIconWrapClass(ciDesk)}>
                      <FileWarning className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Collection Issues</h3>
                    <p className="text-sm text-slate-500">
                      {(admin.role === "city_manager" || admin.role === "tax_daroga") && ciCounts?.open
                        ? `${ciCounts.open} open issue(s) waiting for your notice.`
                        : admin.role === "deputy_commissioner" && ciCounts?.removals
                          ? `${ciCounts.removals} receiving cop${ciCounts.removals === 1 ? "y" : "ies"} - removal waiting for your approval.`
                          : admin.role === "city_manager" || admin.role === "tax_daroga"
                            ? "Issue the standard legal notice for reported collection issues."
                            : `Collection issues reported by Tax Collectors - open, notice issued, resolved.${ciCounts ? ` ${ciCounts.open} open, ${ciCounts.notice_issued} with notice.` : ""}`}
                    </p>
                  </Link>
                )}
                {showCollectedHoldings && (
                  <Link href="/admin/collected-holdings" className={cardClass}>
                    <span className={iconWrapClass}>
                      <CalendarDays className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Holdings Collected on a Day</h3>
                    <p className="text-sm text-slate-500">Every holding whose tax was collected on a chosen day, with amount, mode and collector - each opens its property-wise report.</p>
                  </Link>
                )}
                {showDuesReport && (
                  <Link href="/admin/dues-report" className={cardClass}>
                    <span className={iconWrapClass}>
                      <FileSpreadsheet className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Holdings with Dues (Excel)</h3>
                    <p className="text-sm text-slate-500">Holding no., old holding no., ward, mobile, tax paid till and amount pending - for targeting collection.</p>
                  </Link>
                )}
              </DashboardGroup>

              <DashboardGroup id="property-records" title="Property Records" description="Manage properties, property-wise report, uploaded holdings, disputed holdings, field survey flags, all property changes, old holding rows, pre-2011 ARV entry and discrepancy approvals." icon={<ClipboardCheck className="h-6 w-6" strokeWidth={1.8} />} highlight={(myDiscrepancyPendingCount ?? 0) > 0 || (solidWastePendingCount ?? 0) > 0 || (migDesk && (migPending ?? 0) > 0) || (arvCorrectionPending ?? 0) > 0}>
                {showRenumberHolding && (
                  <Link href="/admin/properties-manage" className={cardClass}>
                    <span className={iconWrapClass}>
                      <RefreshCw className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Manage Properties</h3>
                    <p className="text-sm text-slate-500">Renumber, rename, delete, or bulk-clean up holding numbers.</p>
                  </Link>
                )}
                {showAgencyPropertyReports && (
                  <Link href="/admin/property-wise-report" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Home className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Property-wise Report</h3>
                    <p className="text-sm text-slate-500">Search a holding for full details, dues, demand notices, payments and field visits.</p>
                  </Link>
                )}
                {showPropertyWiseReport && (
                  <Link href="/admin/property-wise-report" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Home className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Property-wise Report</h3>
                    <p className="text-sm text-slate-500">Search a holding for full details, tax pending, change log, discrepancy/re-survey flags, and surveyor visits.</p>
                  </Link>
                )}
                {showHoldingImportReview && (
                  <Link href="/admin/holding-imports" className={deskCardClass(resolutionsWaiting)}>
                    <span className={deskIconWrapClass(resolutionsWaiting)}>
                      <ClipboardCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">
                      {admin.role === "city_manager" || admin.role === "deputy_commissioner" ? "Uploaded Holdings - Progress" : "Uploaded Holdings - Review"}
                      {resolutionsWaiting ? <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs text-white">{resolutionsWaiting}</span> : null}
                    </h3>
                    <p className="text-sm text-slate-500">
                      {isCommissioner
                        ? "Give final approval - integrate reviewed holdings into the live data, and approve how held-back holdings are resolved."
                        : admin.role === "city_manager" || admin.role === "deputy_commissioner"
                          ? "Follow each bulk upload (view only) - the Tax Daroga reviews and the Municipal Commissioner gives final approval."
                          : "Review bulk-uploaded holdings and keep out any that should not go live. The Municipal Commissioner gives final approval."}
                    </p>
                  </Link>
                )}
                {showDisputedHoldings && (
                  <Link href="/admin/disputed-holdings" className={cardClass}>
                    <span className={iconWrapClass}>
                      <AlertTriangle className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Disputed Holdings</h3>
                    <p className="text-sm text-slate-500">Flag a holding after an owner objection - no payment, no demand notice and hidden from public search until cleared.</p>
                  </Link>
                )}
                {showResurveyFlags && (
                  <Link href="/admin/resurvey-flags" className={cardClass}>
                    <span className={iconWrapClass}>
                      <FileWarning className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Re-Survey Flags</h3>
                    <p className="text-sm text-slate-500">Holdings flagged by Tax Collectors as looking different on the ground.</p>
                  </Link>
                )}
                {showAllPropertyChanges && (
                  <Link href="/admin/all-changes" className={cardClass}>
                    <span className={iconWrapClass}>
                      <LayoutGrid className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">All Property Changes</h3>
                    <p className="text-sm text-slate-500">Every mutation request, done and in process, grouped by category.</p>
                  </Link>
                )}
                {(isCommissioner || admin.role === "tax_daroga") && (
                  <Link href="/admin/migrated-holdings-review" className={cardClass}>
                    <span className={iconWrapClass}>
                      <ClipboardCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Old Holdings - Rows to Review</h3>
                    <p className="text-sm text-slate-500">Rows of the old-holding upload that were held back: see the issue, correct and import, or discard - one by one.</p>
                  </Link>
                )}
                {["tax_daroga", "city_manager", "deputy_commissioner", "commissioner"].includes(admin.role) && <Pre2011ArvCard role={admin.role} />}
                {showPropertyDiscrepancyRequests && (
                  <Link href="/admin/property-discrepancy-requests" className={deskCardClass(myDiscrepancyPendingCount)}>
                    <span className={deskIconWrapClass(myDiscrepancyPendingCount)}>
                      <ClipboardCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Property Discrepancy Approvals</h3>
                    <p className="text-sm text-slate-500">
                      {myDiscrepancyPendingCount === null
                        ? "Review a Tax Collector's field-found correction at your stage."
                        : `${myDiscrepancyPendingCount} request${myDiscrepancyPendingCount === 1 ? "" : "s"} currently waiting on your desk.`}
                    </p>
                  </Link>
                )}
                {showReportPropertyDiscrepancy && (
                  <Link href="/admin/report-property-discrepancy" className={cardClass}>
                    <span className={iconWrapClass}>
                      <AlertTriangle className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Report Property Discrepancy</h3>
                    <p className="text-sm text-slate-500">Found something that doesn&apos;t match the records? Submit the corrected details for review.</p>
                  </Link>
                )}
                {showMyDiscrepancyReports && (
                  <Link href="/admin/my-discrepancy-reports" className={cardClass}>
                    <span className={iconWrapClass}>
                      <ClipboardList className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">My Discrepancy Reports</h3>
                    <p className="text-sm text-slate-500">See what you&apos;ve reported and its status - including any sent back for correction.</p>
                  </Link>
                )}
                {showMigApprovals && (
                  <Link href="/admin/mig-records" className={migDesk ? deskCardClass(migPending) : cardClass}>
                    <span className={migDesk ? deskIconWrapClass(migPending) : iconWrapClass}>
                      <ClipboardCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Old Records (MIG) - Approvals</h3>
                    <p className="text-sm text-slate-500">
                      {migDesk && migPending
                        ? `${migPending.toLocaleString("en-IN")} uploaded old record(s) waiting on your desk.`
                        : admin.role === "tax_daroga"
                          ? "Review the uploaded old records verified by the Operator and forward them to the City Manager."
                          : admin.role === "city_manager"
                            ? "Approve the uploaded old records forwarded by the Tax Daroga - each gets its MIG- number."
                            : `Progress, desk-wise: uploaded old records (Operator, Tax Daroga, City Manager gives MIG-) and the surveyors' details entries (Tax Daroga checks, City Manager approves - MNN-).${migPending ? ` ${migPending.toLocaleString("en-IN")} uploads awaiting approval.` : ""}`}
                    </p>
                  </Link>
                )}
                {showSolidWasteApprovals && (
                  <Link href="/admin/solid-waste-approvals" className={deskCardClass(solidWastePendingCount)}>
                    <span className={deskIconWrapClass(solidWastePendingCount)}>
                      <ClipboardCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Solid Waste User Type Approvals</h3>
                    <p className="text-sm text-slate-500">
                      {solidWastePendingCount
                        ? `${solidWastePendingCount} waiting on your desk.`
                        : admin.role === "tax_daroga"
                          ? "Approve solid waste user types entered by Tax Collectors (final)."
                          : "Approve solid waste user types still waiting at your stage."}
                    </p>
                  </Link>
                )}
              </DashboardGroup>

              <DashboardGroup id="demand-notices" title="Demand Notices" description="Bulk and ward-wise demand notices, receiving copies, notices report and cancellation requests." icon={<FileWarning className="h-6 w-6" strokeWidth={1.8} />} highlight={false}>
                {showBulkDemandNotices && (
                  <Link href="/admin/demand-notices" className={cardClass}>
                    <span className={iconWrapClass}>
                      <FileWarning className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Bulk Demand Notices</h3>
                    <p className="text-sm text-slate-500">Generate demand notices for every holding that doesn&apos;t have one yet.</p>
                  </Link>
                )}
                {showAgencyNotices && (
                  <Link href="/admin/agency-notices" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Printer className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Ward-wise Demand Notices</h3>
                    <p className="text-sm text-slate-500">Print the demand notices of all holdings with dues pending in a ward, as 1-2 PDF files.</p>
                  </Link>
                )}
                {showNoticeReceivingUpload && (
                  <Link href="/admin/notice-receiving-upload" className={cardClass}>
                    <span className={iconWrapClass}>
                      <FileText className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Upload Notice Receiving Copy</h3>
                    <p className="text-sm text-slate-500">Photograph and upload the signed receiving slip torn from a printed demand notice (up to 2 photos per notice).</p>
                  </Link>
                )}
                {showNoticeReceivingCopies && (
                  <Link href="/admin/notice-receiving-copies" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Receipt className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Notice Receiving Copies</h3>
                    <p className="text-sm text-slate-500">Read-only list of signed demand notice copies uploaded by Tax Collectors.</p>
                  </Link>
                )}
                {showDuesReport && (
                  <Link href="/admin/notice-reports" className={cardClass}>
                    <span className={iconWrapClass}>
                      <CalendarDays className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Notices Report</h3>
                    <p className="text-sm text-slate-500">Demand notices served, trade licence notices issued and applications received - by day or period, ward-wise and Tax Collector-wise.</p>
                  </Link>
                )}
                {showCancellationRequests && (
                  <Link href="/admin/cancellation-requests" className={cardClass}>
                    <span className={iconWrapClass}>
                      <XCircle className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Cancellation Requests</h3>
                    <p className="text-sm text-slate-500">Requests to cancel a demand notice or payment receipt.</p>
                  </Link>
                )}
              </DashboardGroup>

              <DashboardGroup id="property-upload" title="Migrated Holding Surveys" description="Assigning old holdings for survey, the surveyor's work and final sign-off." icon={<Upload className="h-6 w-6" strokeWidth={1.8} />} highlight={false}>

                {showMigratedHoldingsAssign && (
                  <Link href="/admin/migrated-holdings-assign" className={cardClass}>
                    <span className={iconWrapClass}>
                      <UserCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Migrated Holding Surveys</h3>
                    <p className="text-sm text-slate-500">Assign old holdings to a Tax Daroga and give final sign-off.</p>
                  </Link>
                )}
              </DashboardGroup>

              <DashboardGroup id="field-survey" title="Field Survey" description="Surveys, field work, old records (MIG) and missing houses." icon={<MapPin className="h-6 w-6" strokeWidth={1.8} />} highlight={(surveyWorklistPending ?? 0) > 0 || (oldMigToSurvey ?? 0) > 0}>
                {admin.role === "tax_surveyor" && (
                  <Link href="/admin/my-field-work" className={cardClass}>
                    <span className={iconWrapClass}>
                      <ClipboardList className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">My Field Work</h3>
                    <p className="text-sm text-slate-500">Everything assigned to you - new holdings, mutations, remeasurements and old holding surveys - in one list.</p>
                  </Link>
                )}
                {showMigratedHoldingsSurveyor && (
                  <Link href="/admin/migrated-holdings-surveyor" className={cardClass}>
                    <span className={iconWrapClass}>
                      <ClipboardList className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">My Migrated Holding Surveys</h3>
                    <p className="text-sm text-slate-500">Assign to a Tax Surveyor, verify submissions, revert if needed.</p>
                  </Link>
                )}
                {["tax_surveyor", "mig_surveyor", "tax_collector", "tax_daroga", "city_manager", "deputy_commissioner", "commissioner"].includes(admin.role) && (
                  <Link href="/admin/already-registered" className={deskCardClass(alreadyRegisteredPending)}>
                    <span className={deskIconWrapClass(alreadyRegisteredPending)}>
                      <ClipboardCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">
                      Already Registered - Survey Reports
                      {alreadyRegisteredPending ? <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs text-white">{alreadyRegisteredPending}</span> : null}
                    </h3>
                    <p className="text-sm text-slate-500">
                      {admin.role === "tax_daroga"
                        ? "Properties found during the survey to be already registered - compare with the existing holding and approve or reject."
                        : "Properties reported during the MIG / uploaded-holding survey as already registered, and the Tax Daroga's decision."}
                    </p>
                  </Link>
                )}
                {["tax_surveyor", "mig_surveyor", "tax_daroga", "city_manager", "deputy_commissioner", "commissioner"].includes(admin.role) && (
                  <Link href="/admin/ward-holdings-list" className={cardClass}>
                    <span className={iconWrapClass}>
                      <ClipboardList className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Ward Holdings List</h3>
                    <p className="text-sm text-slate-500">Print or download every registered holding of a ward, by locality - mark where each is and cover a whole area in one visit.</p>
                  </Link>
                )}
                {showMigratedHoldingsMySurveys && (
                  <Link href="/admin/migrated-holdings-my-surveys" className={cardClass}>
                    <span className={iconWrapClass}>
                      <ClipboardList className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">My Surveys</h3>
                    <p className="text-sm text-slate-500">Enter real floor-wise details for old holdings assigned to you.</p>
                  </Link>
                )}
                {showInitiateSurvey && (
                  <Link href="/admin/initiate-survey" className={cardClass}>
                    <span className={iconWrapClass}>
                      <ClipboardCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Initiate Survey / Resurvey</h3>
                    <p className="text-sm text-slate-500">Search any holding number to start its survey or resurvey directly.</p>
                  </Link>
                )}
                {showOldRecords && (
                  <Link href="/admin/old-records" className={deskCardClass(oldMigToSurvey)}>
                    <span className={deskIconWrapClass(oldMigToSurvey)}>
                      <ClipboardList className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">
                      Old Records (MIG)
                      {oldMigToSurvey ? <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs text-white">{oldMigToSurvey}</span> : null}
                    </h3>
                    <p className="text-sm text-slate-500">
                      Old houses with an old tax receipt but no MUNG id: find the old record ward-wise (old holding no., PID, owner) and add its full details.
                    </p>
                  </Link>
                )}
                {showUnsurveyedHouseEntry && (
                  <Link href="/admin/unsurveyed-house-entry" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Home className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Record Missing House</h3>
                    <p className="text-sm text-slate-500">A house you found that is in neither the holding database nor the old MUNG-MIG data - GPS, photo, ward, address, landmark.</p>
                  </Link>
                )}
                {showUnsurveyedHouses && (
                  <Link href="/admin/unsurveyed-houses" className={cardClass}>
                    <span className={iconWrapClass}>
                      <List className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Missing Houses List</h3>
                    <p className="text-sm text-slate-500">Houses recorded as missing - found on the ground but in no record. Read-only.</p>
                  </Link>
                )}
                {["tax_surveyor", "tax_daroga", "city_manager", "commissioner"].includes(admin.role) && (
                  <Link href="/admin/property-survey-worklist" className={deskCardClass(surveyWorklistPending)}>
                    <span className={deskIconWrapClass(surveyWorklistPending)}>
                      <ClipboardList className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">
                      Property Survey Worklist
                      {surveyWorklistPending ? <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs text-white">{surveyWorklistPending}</span> : null}
                    </h3>
                    <p className="text-sm text-slate-500">
                      {admin.role === "tax_surveyor"
                        ? "Holdings of your wards to survey - enter every floor; it goes to the Tax Daroga."
                        : admin.role === "tax_daroga"
                          ? "Surveys from the ward Tax Surveyors waiting for your check and approval."
                          : "Holdings whose area / floors are not on record: surveyed by the ward's Tax Surveyor, approved by the Tax Daroga."}
                    </p>
                  </Link>
                )}
              </DashboardGroup>

              <DashboardGroup id="staff" title="Staff &amp; Assignments" description="Collection staff documents (KYC), Tax Surveyor wards, surveyor and Tax Collector assignments." icon={<UserCheck className="h-6 w-6" strokeWidth={1.8} />} highlight={(kycPending ?? 0) > 0}>
                {showStaffKyc && (
                  <Link href="/admin/staff-kyc" className={deskCardClass(kycPending)}>
                    <span className={deskIconWrapClass(kycPending)}>
                      <ShieldCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">
                      {isKycStaff ? "My Identity Documents" : "Collection Staff Documents"}
                      {kycPending ? <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs text-white">{kycPending}</span> : null}
                    </h3>
                    <p className="text-sm text-slate-500">
                      {isKycStaff
                        ? "Your passport photograph, Aadhaar, PAN, appointment letter, ID card and police verification, and their approval."
                        : admin.role === "tax_daroga"
                          ? "Upload passport photograph, Aadhaar, PAN, appointment letter, ID card and police verification of collection staff for approval."
                          : "Passport photograph, Aadhaar, PAN, appointment letter, ID card and police verification of collection staff - review to activate their logins."}
                    </p>
                  </Link>
                )}
                {isCommissioner && (
                  <Link href="/admin/surveyor-wards" className={cardClass}>
                    <span className={iconWrapClass}>
                      <MapIcon className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Tax Surveyor &amp; MIG Surveyor Wards</h3>
                    <p className="text-sm text-slate-500">Give wards to Tax Surveyors (requests from a ward go to its surveyor automatically) and to MIG Surveyors.</p>
                  </Link>
                )}
                {showSurveyorAssignments && (
                  <Link href="/admin/surveyor-assignments" className={cardClass}>
                    <span className={iconWrapClass}>
                      <UserCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Surveyor Assignments</h3>
                    <p className="text-sm text-slate-500">
                      {admin.role === "tax_daroga"
                        ? "Give new holding, mutation and remeasurement requests to a specific Tax Surveyor."
                        : "See which Tax Surveyor has each new holding, mutation and remeasurement request."}
                    </p>
                  </Link>
                )}
                {showTaxCollectorAssignments && (
                  <Link href="/admin/tax-collector-assignments" className={cardClass}>
                    <span className={iconWrapClass}>
                      <UserCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Tax Collector Assignments</h3>
                    <p className="text-sm text-slate-500">Choose which City Manager reviews each Tax Collector&apos;s cancellation requests.</p>
                  </Link>
                )}
              </DashboardGroup>
            </div>
          </>
        )}

        {shopGroupVisible && (
          <>
            <h2 className={groupHeadingClass}>Shops</h2>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              <DashboardGroup id="shop-approvals" title="Shop Approvals" description="Agreement approvals, agreement documents, shops pending publication, edit approvals and demand / receipt actions." icon={<ClipboardCheck className="h-6 w-6" strokeWidth={1.8} />} highlight={(myShopStagePendingCount ?? 0) > 0}>
                {showShopAgreementApprovals && (
                  <Link href="/admin/shop-agreement-requests" className={deskCardClass(myShopStagePendingCount)}>
                    <span className={deskIconWrapClass(myShopStagePendingCount)}>
                      <ShoppingBag className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Shop Agreement Approvals</h3>
                    <p className="text-sm text-slate-500">
                      {myShopStagePendingCount === null
                        ? "Review shop agreement requests waiting on your desk."
                        : `${myShopStagePendingCount} request${myShopStagePendingCount === 1 ? "" : "s"} currently waiting on your desk.`}
                    </p>
                  </Link>
                )}
                {showShopAgreementDocumentRequests && (
                  <Link href="/admin/shop-agreement-document-requests" className={cardClass}>
                    <span className={iconWrapClass}>
                      <FileClock className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Shop Agreement Approvals</h3>
                    <p className="text-sm text-slate-500">
                      {admin.role === "commissioner"
                        ? "Agreements uploaded by the Stall Prabhari - approve to save them permanently."
                        : "Agreements you uploaded that are waiting for the Municipal Commissioner."}
                    </p>
                  </Link>
                )}
                {showShopsPendingPublication && (
                  <Link href="/admin/shops-pending-publication" className={cardClass}>
                    <span className={iconWrapClass}>
                      <ShieldCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Shops Pending Publication</h3>
                    <p className="text-sm text-slate-500">Review newly-entered shops before they&apos;re publicly listed as available.</p>
                  </Link>
                )}
                {showShopEditApprovals && (
                  <Link href="/admin/shop-edit-requests" className={cardClass}>
                    <span className={iconWrapClass}>
                      <FileClock className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Shop Edit Approvals</h3>
                    <p className="text-sm text-slate-500">Review proposed edits to existing shops&apos; details.</p>
                  </Link>
                )}
                {showDemandReceiptActions && (
                  <Link href="/admin/shop-demand-actions" className={cardClass}>
                    <span className={iconWrapClass}>
                      <XCircle className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Demand / Receipt Actions</h3>
                    <p className="text-sm text-slate-500">Cancel or supersede a demand notice, or cancel a payment receipt.</p>
                  </Link>
                )}
              </DashboardGroup>

              <DashboardGroup id="shop-rentals" title="Shop Rentals" description="Rental applications, rental preferences and the rate per sqft." icon={<Store className="h-6 w-6" strokeWidth={1.8} />} highlight={(myRentalAppPendingCount ?? 0) > 0}>
                {showShopRentalApplications && (
                  <Link href="/admin/shop-rental-applications" className={deskCardClass(myRentalAppPendingCount)}>
                    <span className={deskIconWrapClass(myRentalAppPendingCount)}>
                      <Store className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Shop Rental Applications</h3>
                    <p className="text-sm text-slate-500">
                      {myRentalAppPendingCount === null
                        ? "Review new tenant applications waiting on your desk."
                        : `${myRentalAppPendingCount} application${myRentalAppPendingCount === 1 ? "" : "s"} currently waiting on your desk.`}
                    </p>
                  </Link>
                )}
                {showShopRentalPreferences && (
                  <Link href="/admin/shop-rental-preferences" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Store className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Shop Rental Preferences</h3>
                    <p className="text-sm text-slate-500">Match market/size/bid preferences to vacant shops and allot one.</p>
                  </Link>
                )}
                {showShopRateReport && (
                  <Link href="/admin/shop-rate-report" className={cardClass}>
                    <span className={iconWrapClass}>
                      <BarChart3 className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Shop Rate per Sqft</h3>
                    <p className="text-sm text-slate-500">See which occupied shops are renting below market rate.</p>
                  </Link>
                )}
              </DashboardGroup>

              <DashboardGroup id="shop-records" title="Shop Records" description="Shop inspection, shop-wise report, rent notices, agreement documents, flagged shops, bulk upload and manage shops." icon={<ShoppingBag className="h-6 w-6" strokeWidth={1.8} />} highlight={false}>
                {showShopInspection && (
                  <Link href="/admin/shop-inspection" className={cardClass}>
                    <span className={iconWrapClass}>
                      <ClipboardCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Shop Inspection</h3>
                    <p className="text-sm text-slate-500">Search a shop and record irregularities found on-site.</p>
                  </Link>
                )}
                {showShopWiseReport && (
                  <Link href="/admin/shop-wise-report" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Store className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Shop-wise Report</h3>
                    <p className="text-sm text-slate-500">Every shop, filterable by market - open one for full details, agreement history, and to flag issues.</p>
                  </Link>
                )}
                {isStallPrabhari && (
                  <Link href="/admin/receipt-search" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Receipt className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Receipt Search</h3>
                    <p className="text-sm text-slate-500">Find any shop rent receipt by its receipt number and view or print it.</p>
                  </Link>
                )}
                {showShopAgreementDocuments && (
                  <Link href="/admin/shop-rent-notices" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Receipt className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Shop Rent Notices</h3>
                    <p className="text-sm text-slate-500">
                      {admin.role === "stall_prabhari"
                        ? "Market-wise: issue rent notices, print (with receiving copy), record the service and follow-up notices."
                        : "Market-wise rent notices issued by the Stall Prabhari and how their service went."}
                    </p>
                  </Link>
                )}
                {showShopAgreementDocuments && (
                  <Link href="/admin/shop-agreement-documents" className={cardClass}>
                    <span className={iconWrapClass}>
                      <FileClock className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Shop Agreements</h3>
                    <p className="text-sm text-slate-500">
                      {admin.role === "stall_prabhari"
                        ? "Upload agreements (number, date, PDF) and see every agreement saved for each shop."
                        : "Every agreement saved for each shop, and those waiting for approval."}
                    </p>
                  </Link>
                )}
                {showShopFlags && (
                  <Link href="/admin/shop-flags" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Flag className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Flagged Shops</h3>
                    <p className="text-sm text-slate-500">Respond to shops the Commissioner or City Manager flagged for correction or justification.</p>
                  </Link>
                )}
                {showBulkUploadShops && (
                  <Link href="/admin/shops-bulk-upload" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Store className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Bulk Upload Shops</h3>
                    <p className="text-sm text-slate-500">Import shops and their current tenancy from a CSV file.</p>
                  </Link>
                )}
                {showManageShops && (
                  <Link href="/admin/shops-manage" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Trash2 className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Manage Shops</h3>
                    <p className="text-sm text-slate-500">Delete a shop entered in error - blocked if it has any active payments.</p>
                  </Link>
                )}
              </DashboardGroup>
            </div>
          </>
        )}

        {tradeLicenseGroupVisible && (
          <>
            <h2 className={groupHeadingClass}>Trade License</h2>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {showTradeLicenseApplications && (
                <Link href="/admin/trade-license-requests" className={deskCardClass(myTradeLicensePendingCount)}>
                  <span className={deskIconWrapClass(myTradeLicensePendingCount)}>
                    <Award className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">Trade License Applications</h3>
                  <p className="text-sm text-slate-500">
                    {myTradeLicensePendingCount === null
                      ? "Review trade license applications waiting on your desk."
                      : `${myTradeLicensePendingCount} application${myTradeLicensePendingCount === 1 ? "" : "s"} currently waiting on your desk.`}
                  </p>
                </Link>
              )}

              {showTradeLicenseReporting && (
                <Link href="/admin/trade-license-dashboard" className={cardClass}>
                  <span className={iconWrapClass}>
                    <BarChart3 className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">Trade License - Reporting</h3>
                  <p className="text-sm text-slate-500">Received, pendency, disposal rate, and anything overdue 2+ weeks.</p>
                </Link>
              )}
            </div>
          </>
        )}

        {streetlightGroupVisible && (
          <>
            <h2 className={groupHeadingClass}>Streetlights</h2>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {isStreetlightReporterRole && (
                <Link href="/admin/report-streetlight-fault" className={cardClass}>
                  <span className={iconWrapClass}>
                    <AlertTriangle className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">Report Streetlight Fault</h3>
                  <p className="text-sm text-slate-500">Report a damaged or non-functional streetlight noticed in the field.</p>
                </Link>
              )}

              {showStreetlightReports && (
                <Link href="/admin/streetlight-reports" className={cardClass}>
                  <span className={iconWrapClass}>
                    <BarChart3 className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">Street Light Reports</h3>
                  <p className="text-sm text-slate-500">Ward-wise, street-wise and agency-wise reports, downloadable for Excel.</p>
                </Link>
              )}

            </div>
          </>
        )}

        {employeeDatabaseGroupVisible && (
          <>
            <h2 className={groupHeadingClass}>Employee Database</h2>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {showEmployeeDatabaseEntry && (
                <Link href="/admin/employee-database-entry" className={cardClass}>
                  <span className={iconWrapClass}>
                    <Users className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">Employee Database Entry</h3>
                  <p className="text-sm text-slate-500">Search by Aadhaar to correct/delete a record, or add a new one.</p>
                </Link>
              )}

              {showEmployeeDatabaseList && (
                <Link href="/admin/employee-database-list" className={cardClass}>
                  <span className={iconWrapClass}>
                    <List className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">All Employee Records</h3>
                  <p className="text-sm text-slate-500">Every record entered so far, with verification status.</p>
                </Link>
              )}

              {showEmployeeDatabaseVerify && (
                <Link href="/admin/employee-database-verify" className={cardClass}>
                  <span className={iconWrapClass}>
                    <UserCheck className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">Employee Records - Verification</h3>
                  <p className="text-sm text-slate-500">Verify new employee database entries.</p>
                </Link>
              )}

              {showEmployeeDatabaseProgress && (
                <Link href="/admin/employee-database-progress" className={cardClass}>
                  <span className={iconWrapClass}>
                    <BarChart3 className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                  <h3 className="mb-1.5 text-base font-semibold text-slate-900">Employee Database Progress</h3>
                  <p className="text-sm text-slate-500">How the municipal employee database build-out is going.</p>
                </Link>
              )}
            </div>
          </>
        )}

        {miscGroupVisible && (
          <>
            <h2 className={groupHeadingClass}>Administration &amp; Maps</h2>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              <DashboardGroup id="administration" title="Administration" description="Crematorium, community halls, garden entry tickets, logins, operators, document archive, website documents and Who&apos;s Who, attendance report and revert audit trail." icon={<ShieldCheck className="h-6 w-6" strokeWidth={1.8} />} highlight={admin.role === "commissioner" && (hallApplications ?? 0) > 0}>
                {showGardens && (
                  <Link href="/admin/crematorium" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Flame className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Electric Crematorium</h3>
                    <p className="text-sm text-slate-500">Cremation tickets cut at every counter, collection by counter and payment mode, and the cremation fee.</p>
                  </Link>
                )}
                {showGardens && (
                  <Link href="/admin/community-halls" className={deskCardClass(admin.role === "commissioner" ? hallApplications : null)}>
                    <span className={deskIconWrapClass(admin.role === "commissioner" ? hallApplications : null)}>
                      <Building2 className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Community Hall Bookings</h3>
                    <p className="text-sm text-slate-500">
                      {admin.role === "commissioner" && hallApplications
                        ? `${hallApplications} application${hallApplications > 1 ? "s" : ""} waiting for approval.`
                        : "Halls, rent and deposit, applications, payments and deposit refunds."}
                    </p>
                  </Link>
                )}
                {showGardens && (
                  <Link href="/admin/gardens" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Trees className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Garden Entry Tickets</h3>
                    <p className="text-sm text-slate-500">Gardens and entry fee, counter logins, QR poster, and the daily ticket collection report.</p>
                  </Link>
                )}
                {showManageLogins && (
                  <Link href="/admin/manage-logins" className={cardClass}>
                    <span className={iconWrapClass}>
                      <ShieldCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Manage Logins</h3>
                    <p className="text-sm text-slate-500">Activate or deactivate Tax Daroga, Tax Collector, and other officer logins.</p>
                  </Link>
                )}
                {isCommissioner && (
                  <Link href="/admin/website-content" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Globe className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Website Content</h3>
                    <p className="text-sm text-slate-500">Dignitaries&apos; photos on the home page, the photo gallery of events, and links to other government websites.</p>
                  </Link>
                )}
                {showWhosWho && (
                  <Link href="/whos-who-manager?as=admin" className={cardClass}>
                    <span className={iconWrapClass}>
                      <UserCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Website Who&apos;s Who</h3>
                    <p className="text-sm text-slate-500">
                      {admin.role === "city_manager"
                        ? "Verify Who's Who entries made by operators and forward them to the DMC."
                        : admin.role === "deputy_commissioner"
                          ? "Approve verified Who's Who entries and publish them on the website."
                          : "See the Who's Who entries and where each one is in the approval chain."}
                    </p>
                  </Link>
                )}
                {showOperators && (
                  <Link href="/admin/operators" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Users className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Operators</h3>
                    <p className="text-sm text-slate-500">Activate or deactivate counter operator accounts.</p>
                  </Link>
                )}
                {showDocumentArchive && (
                  <Link href="/admin/document-archive" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Archive className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Document Archive</h3>
                    <p className="text-sm text-slate-500">Look up any past demand notice, receipt, or violation notice - view only.</p>
                  </Link>
                )}
                {showPublicDocuments && (
                  <Link href="/admin/public-documents" className={cardClass}>
                    <span className={iconWrapClass}>
                      <FileText className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Website Documents &amp; Reports</h3>
                    <p className="text-sm text-slate-500">Upload reports and documents to publish on the public website.</p>
                  </Link>
                )}
                {showAttendanceReport && (
                  <Link href="/admin/attendance-report" className={cardClass}>
                    <span className={iconWrapClass}>
                      <Download className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Field Staff Attendance Report</h3>
                    <p className="text-sm text-slate-500">Download the monthly attendance CSV for sanitation staff and drivers.</p>
                  </Link>
                )}
                {showRevertAuditTrail && (
                  <Link href="/admin/revert-audit-trail" className={cardClass}>
                    <span className={iconWrapClass}>
                      <RotateCcw className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Revert Audit Trail</h3>
                    <p className="text-sm text-slate-500">Property mutations and shop agreements sent back to operators for correction.</p>
                  </Link>
                )}
              </DashboardGroup>

              <DashboardGroup id="maps" title="Maps &amp; Building Permits" description="Holding coordinates, GIS map and building plan permits." icon={<MapIcon className="h-6 w-6" strokeWidth={1.8} />} highlight={false}>
                {showAssignCoordinates && (
                  <Link href="/admin/assign-coordinates" className={cardClass}>
                    <span className={iconWrapClass}>
                      <MapPin className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Assign Holding Coordinates</h3>
                    <p className="text-sm text-slate-500">Search a holding and capture its GPS point or boundary polygon.</p>
                  </Link>
                )}
                {["assistant_town_planning_supervisor", "assistant_architect", "commissioner", "deputy_commissioner", "city_manager"].includes(admin.role) && (
                  <Link href="/admin/gis-mapping" className={cardClass}>
                    <span className={iconWrapClass}>
                      <MapIcon className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">
                      GIS Holding Mapping
                      {admin.role === "assistant_architect" && gisPending ? (
                        <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs text-white">{gisPending}</span>
                      ) : null}
                    </h3>
                    <p className="text-sm text-slate-500">
                      {admin.role === "assistant_town_planning_supervisor"
                        ? "Map parcels and buildings of your wards to holding numbers."
                        : admin.role === "assistant_architect"
                          ? "Approve parcel and building mappings sent by the ATPS; upload the base map."
                          : "Base map parcels and buildings mapped to holdings, ward-wise progress."}
                    </p>
                  </Link>
                )}
                {showGisMap && (
                  <Link href="/admin/gis-map" className={cardClass}>
                    <span className={iconWrapClass}>
                      <MapIcon className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">GIS Map</h3>
                    <p className="text-sm text-slate-500">View every holding&apos;s assigned coordinates on one map.</p>
                  </Link>
                )}
                {showBuildingMapApproval && (
                  <Link href="/admin/building-permits" className={cardClass}>
                    <span className={iconWrapClass}>
                      <ClipboardCheck className="h-6 w-6" strokeWidth={1.8} />
                    </span>
                    <h3 className="mb-1.5 text-base font-semibold text-slate-900">Building Plan Permits (earlier applications)</h3>
                    <p className="text-sm text-slate-500">Offline - new applications are now on the departmental portal. Applications made here earlier: process, approve and view.</p>
                  </Link>
                )}
              </DashboardGroup>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

/** A Garden Counter login has only the ticket counter. */
function OpenScreen({ href, label }: { href: string; label: string }) {
  useEffect(() => {
    window.location.replace(href);
  }, [href]);
  return <div className="flex min-h-screen items-center justify-center text-sm text-slate-400">Opening {label}…</div>;
}

function GardenCounterRedirect() {
  useEffect(() => {
    window.location.replace("/admin/garden-counter");
  }, []);
  return <div className="flex min-h-screen items-center justify-center text-sm text-slate-400">Opening the garden counter…</div>;
}
