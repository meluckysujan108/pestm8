/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as access from "../access.js";
import type * as accountEmails from "../accountEmails.js";
import type * as accountSwitches from "../accountSwitches.js";
import type * as addressLookup from "../addressLookup.js";
import type * as adminInvite from "../adminInvite.js";
import type * as analytics from "../analytics.js";
import type * as auditLog from "../auditLog.js";
import type * as auth from "../auth.js";
import type * as bin from "../bin.js";
import type * as businessInvites from "../businessInvites.js";
import type * as businesses from "../businesses.js";
import type * as clientContacts from "../clientContacts.js";
import type * as clientImports from "../clientImports.js";
import type * as clientMatchHints from "../clientMatchHints.js";
import type * as clientMerge from "../clientMerge.js";
import type * as clientRequests from "../clientRequests.js";
import type * as clients from "../clients.js";
import type * as crons from "../crons.js";
import type * as customTemplates from "../customTemplates.js";
import type * as dashboard from "../dashboard.js";
import type * as deliveries from "../deliveries.js";
import type * as demo_cleanup from "../demo/cleanup.js";
import type * as demo_clients from "../demo/clients.js";
import type * as demo_images from "../demo/images.js";
import type * as demo_jobs from "../demo/jobs.js";
import type * as demo_notes from "../demo/notes.js";
import type * as demo_reports from "../demo/reports.js";
import type * as demo_seed from "../demo/seed.js";
import type * as demo_shared from "../demo/shared.js";
import type * as demo_team from "../demo/team.js";
import type * as demo_templates from "../demo/templates.js";
import type * as diagnostics from "../diagnostics.js";
import type * as email from "../email.js";
import type * as emailCopies from "../emailCopies.js";
import type * as emailCopy from "../emailCopy.js";
import type * as http from "../http.js";
import type * as invitations from "../invitations.js";
import type * as jobActivity from "../jobActivity.js";
import type * as jobTypes from "../jobTypes.js";
import type * as jobs from "../jobs.js";
import type * as leave from "../leave.js";
import type * as lib_abn from "../lib/abn.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_accountEmail from "../lib/accountEmail.js";
import type * as lib_actor from "../lib/actor.js";
import type * as lib_analyticsRange from "../lib/analyticsRange.js";
import type * as lib_audit from "../lib/audit.js";
import type * as lib_base64 from "../lib/base64.js";
import type * as lib_bin from "../lib/bin.js";
import type * as lib_businessLogo from "../lib/businessLogo.js";
import type * as lib_capabilities from "../lib/capabilities.js";
import type * as lib_carddav from "../lib/carddav.js";
import type * as lib_clientFacets from "../lib/clientFacets.js";
import type * as lib_clientImport from "../lib/clientImport.js";
import type * as lib_clientMatch from "../lib/clientMatch.js";
import type * as lib_clientRecord from "../lib/clientRecord.js";
import type * as lib_clientRequest from "../lib/clientRequest.js";
import type * as lib_clientScope from "../lib/clientScope.js";
import type * as lib_colours from "../lib/colours.js";
import type * as lib_contactCard from "../lib/contactCard.js";
import type * as lib_contactKeys from "../lib/contactKeys.js";
import type * as lib_contactNames from "../lib/contactNames.js";
import type * as lib_contactPerson from "../lib/contactPerson.js";
import type * as lib_contactsProfile from "../lib/contactsProfile.js";
import type * as lib_dates from "../lib/dates.js";
import type * as lib_diagnostics from "../lib/diagnostics.js";
import type * as lib_drawReportPdf from "../lib/drawReportPdf.js";
import type * as lib_email from "../lib/email.js";
import type * as lib_emailConfig from "../lib/emailConfig.js";
import type * as lib_emailCopyBuild from "../lib/emailCopyBuild.js";
import type * as lib_emailFit from "../lib/emailFit.js";
import type * as lib_emailTheme from "../lib/emailTheme.js";
import type * as lib_fileClaims from "../lib/fileClaims.js";
import type * as lib_findSame from "../lib/findSame.js";
import type * as lib_forecastWindow from "../lib/forecastWindow.js";
import type * as lib_geoapify from "../lib/geoapify.js";
import type * as lib_imageCodecs_index from "../lib/imageCodecs/index.js";
import type * as lib_imageCodecs_wasm from "../lib/imageCodecs/wasm.js";
import type * as lib_imageSize from "../lib/imageSize.js";
import type * as lib_inviteOnly from "../lib/inviteOnly.js";
import type * as lib_inviteTokens from "../lib/inviteTokens.js";
import type * as lib_jobAccess from "../lib/jobAccess.js";
import type * as lib_jobActivity from "../lib/jobActivity.js";
import type * as lib_jobActivityTopics from "../lib/jobActivityTopics.js";
import type * as lib_jobForms from "../lib/jobForms.js";
import type * as lib_jobNotes from "../lib/jobNotes.js";
import type * as lib_jobPeople from "../lib/jobPeople.js";
import type * as lib_jobScope from "../lib/jobScope.js";
import type * as lib_jobStatus from "../lib/jobStatus.js";
import type * as lib_jobTypeList from "../lib/jobTypeList.js";
import type * as lib_jobTypes from "../lib/jobTypes.js";
import type * as lib_leave from "../lib/leave.js";
import type * as lib_licenceClaims from "../lib/licenceClaims.js";
import type * as lib_licences from "../lib/licences.js";
import type * as lib_memberLicences from "../lib/memberLicences.js";
import type * as lib_membershipFacts from "../lib/membershipFacts.js";
import type * as lib_metNorway from "../lib/metNorway.js";
import type * as lib_mfa from "../lib/mfa.js";
import type * as lib_noteAccess from "../lib/noteAccess.js";
import type * as lib_noteTemplates from "../lib/noteTemplates.js";
import type * as lib_optionSets from "../lib/optionSets.js";
import type * as lib_ours from "../lib/ours.js";
import type * as lib_outboxGuards from "../lib/outboxGuards.js";
import type * as lib_paymentLimits from "../lib/paymentLimits.js";
import type * as lib_payments from "../lib/payments.js";
import type * as lib_phone from "../lib/phone.js";
import type * as lib_phoneContactsConfig from "../lib/phoneContactsConfig.js";
import type * as lib_phoneState from "../lib/phoneState.js";
import type * as lib_postcodes from "../lib/postcodes.js";
import type * as lib_prices from "../lib/prices.js";
import type * as lib_products from "../lib/products.js";
import type * as lib_recipients from "../lib/recipients.js";
import type * as lib_recurrence from "../lib/recurrence.js";
import type * as lib_reportContext from "../lib/reportContext.js";
import type * as lib_reportEmail from "../lib/reportEmail.js";
import type * as lib_reportFacts from "../lib/reportFacts.js";
import type * as lib_reportMarkup from "../lib/reportMarkup.js";
import type * as lib_reportPeople from "../lib/reportPeople.js";
import type * as lib_reportSearch from "../lib/reportSearch.js";
import type * as lib_reviewPage from "../lib/reviewPage.js";
import type * as lib_reviews from "../lib/reviews.js";
import type * as lib_richText from "../lib/richText.js";
import type * as lib_sendLimit from "../lib/sendLimit.js";
import type * as lib_seriesStart from "../lib/seriesStart.js";
import type * as lib_signatures from "../lib/signatures.js";
import type * as lib_siteContact from "../lib/siteContact.js";
import type * as lib_siteWork from "../lib/siteWork.js";
import type * as lib_svix from "../lib/svix.js";
import type * as lib_teamRelease from "../lib/teamRelease.js";
import type * as lib_templateSnapshot from "../lib/templateSnapshot.js";
import type * as lib_twoFactorSetup from "../lib/twoFactorSetup.js";
import type * as lib_usualTreatment from "../lib/usualTreatment.js";
import type * as lib_workOrder from "../lib/workOrder.js";
import type * as lib_xeroConfig from "../lib/xeroConfig.js";
import type * as lib_xeroContact from "../lib/xeroContact.js";
import type * as lib_xeroCrypto from "../lib/xeroCrypto.js";
import type * as lib_xeroHooks from "../lib/xeroHooks.js";
import type * as lib_xeroHttp from "../lib/xeroHttp.js";
import type * as lib_xeroMatch from "../lib/xeroMatch.js";
import type * as memberLicences from "../memberLicences.js";
import type * as memberships from "../memberships.js";
import type * as migrations_accessV3 from "../migrations/accessV3.js";
import type * as migrations_activityTopicsV1 from "../migrations/activityTopicsV1.js";
import type * as migrations_archivedClientsToBinV1 from "../migrations/archivedClientsToBinV1.js";
import type * as migrations_clientNumbersV1 from "../migrations/clientNumbersV1.js";
import type * as migrations_jobStatusV1 from "../migrations/jobStatusV1.js";
import type * as migrations_letterheadPestM8V1 from "../migrations/letterheadPestM8V1.js";
import type * as migrations_memberColoursV1 from "../migrations/memberColoursV1.js";
import type * as migrations_notesV2 from "../migrations/notesV2.js";
import type * as migrations_paymentsFromV1 from "../migrations/paymentsFromV1.js";
import type * as migrations_propertyFixesV1 from "../migrations/propertyFixesV1.js";
import type * as migrations_recurringIntervalV1 from "../migrations/recurringIntervalV1.js";
import type * as migrations_reportSnapshotsV1 from "../migrations/reportSnapshotsV1.js";
import type * as migrations_reportsContract from "../migrations/reportsContract.js";
import type * as migrations_reportsLibrary from "../migrations/reportsLibrary.js";
import type * as notes from "../notes.js";
import type * as notesSync from "../notesSync.js";
import type * as optionSets from "../optionSets.js";
import type * as payments from "../payments.js";
import type * as phoneContacts from "../phoneContacts.js";
import type * as phoneContactsHttp from "../phoneContactsHttp.js";
import type * as products from "../products.js";
import type * as properties from "../properties.js";
import type * as recurrences from "../recurrences.js";
import type * as reportAnnotations from "../reportAnnotations.js";
import type * as reportPdf from "../reportPdf.js";
import type * as reportPipeline from "../reportPipeline.js";
import type * as reports from "../reports.js";
import type * as reviews from "../reviews.js";
import type * as setupGuide from "../setupGuide.js";
import type * as snippets from "../snippets.js";
import type * as team from "../team.js";
import type * as teamJoins from "../teamJoins.js";
import type * as templateSettings from "../templateSettings.js";
import type * as twoStepAttempts from "../twoStepAttempts.js";
import type * as twoStepSetups from "../twoStepSetups.js";
import type * as views from "../views.js";
import type * as weather from "../weather.js";
import type * as xero from "../xero.js";
import type * as xeroCallback from "../xeroCallback.js";
import type * as xeroMatch from "../xeroMatch.js";
import type * as xeroSync from "../xeroSync.js";
import type * as xeroTokens from "../xeroTokens.js";
import type * as zoneWeeks from "../zoneWeeks.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  access: typeof access;
  accountEmails: typeof accountEmails;
  accountSwitches: typeof accountSwitches;
  addressLookup: typeof addressLookup;
  adminInvite: typeof adminInvite;
  analytics: typeof analytics;
  auditLog: typeof auditLog;
  auth: typeof auth;
  bin: typeof bin;
  businessInvites: typeof businessInvites;
  businesses: typeof businesses;
  clientContacts: typeof clientContacts;
  clientImports: typeof clientImports;
  clientMatchHints: typeof clientMatchHints;
  clientMerge: typeof clientMerge;
  clientRequests: typeof clientRequests;
  clients: typeof clients;
  crons: typeof crons;
  customTemplates: typeof customTemplates;
  dashboard: typeof dashboard;
  deliveries: typeof deliveries;
  "demo/cleanup": typeof demo_cleanup;
  "demo/clients": typeof demo_clients;
  "demo/images": typeof demo_images;
  "demo/jobs": typeof demo_jobs;
  "demo/notes": typeof demo_notes;
  "demo/reports": typeof demo_reports;
  "demo/seed": typeof demo_seed;
  "demo/shared": typeof demo_shared;
  "demo/team": typeof demo_team;
  "demo/templates": typeof demo_templates;
  diagnostics: typeof diagnostics;
  email: typeof email;
  emailCopies: typeof emailCopies;
  emailCopy: typeof emailCopy;
  http: typeof http;
  invitations: typeof invitations;
  jobActivity: typeof jobActivity;
  jobTypes: typeof jobTypes;
  jobs: typeof jobs;
  "leave": typeof leave;
  "lib/abn": typeof lib_abn;
  "lib/access": typeof lib_access;
  "lib/accountEmail": typeof lib_accountEmail;
  "lib/actor": typeof lib_actor;
  "lib/analyticsRange": typeof lib_analyticsRange;
  "lib/audit": typeof lib_audit;
  "lib/base64": typeof lib_base64;
  "lib/bin": typeof lib_bin;
  "lib/businessLogo": typeof lib_businessLogo;
  "lib/capabilities": typeof lib_capabilities;
  "lib/carddav": typeof lib_carddav;
  "lib/clientFacets": typeof lib_clientFacets;
  "lib/clientImport": typeof lib_clientImport;
  "lib/clientMatch": typeof lib_clientMatch;
  "lib/clientRecord": typeof lib_clientRecord;
  "lib/clientRequest": typeof lib_clientRequest;
  "lib/clientScope": typeof lib_clientScope;
  "lib/colours": typeof lib_colours;
  "lib/contactCard": typeof lib_contactCard;
  "lib/contactKeys": typeof lib_contactKeys;
  "lib/contactNames": typeof lib_contactNames;
  "lib/contactPerson": typeof lib_contactPerson;
  "lib/contactsProfile": typeof lib_contactsProfile;
  "lib/dates": typeof lib_dates;
  "lib/diagnostics": typeof lib_diagnostics;
  "lib/drawReportPdf": typeof lib_drawReportPdf;
  "lib/email": typeof lib_email;
  "lib/emailConfig": typeof lib_emailConfig;
  "lib/emailCopyBuild": typeof lib_emailCopyBuild;
  "lib/emailFit": typeof lib_emailFit;
  "lib/emailTheme": typeof lib_emailTheme;
  "lib/fileClaims": typeof lib_fileClaims;
  "lib/findSame": typeof lib_findSame;
  "lib/forecastWindow": typeof lib_forecastWindow;
  "lib/geoapify": typeof lib_geoapify;
  "lib/imageCodecs/index": typeof lib_imageCodecs_index;
  "lib/imageCodecs/wasm": typeof lib_imageCodecs_wasm;
  "lib/imageSize": typeof lib_imageSize;
  "lib/inviteOnly": typeof lib_inviteOnly;
  "lib/inviteTokens": typeof lib_inviteTokens;
  "lib/jobAccess": typeof lib_jobAccess;
  "lib/jobActivity": typeof lib_jobActivity;
  "lib/jobActivityTopics": typeof lib_jobActivityTopics;
  "lib/jobForms": typeof lib_jobForms;
  "lib/jobNotes": typeof lib_jobNotes;
  "lib/jobPeople": typeof lib_jobPeople;
  "lib/jobScope": typeof lib_jobScope;
  "lib/jobStatus": typeof lib_jobStatus;
  "lib/jobTypeList": typeof lib_jobTypeList;
  "lib/jobTypes": typeof lib_jobTypes;
  "lib/leave": typeof lib_leave;
  "lib/licenceClaims": typeof lib_licenceClaims;
  "lib/licences": typeof lib_licences;
  "lib/memberLicences": typeof lib_memberLicences;
  "lib/membershipFacts": typeof lib_membershipFacts;
  "lib/metNorway": typeof lib_metNorway;
  "lib/mfa": typeof lib_mfa;
  "lib/noteAccess": typeof lib_noteAccess;
  "lib/noteTemplates": typeof lib_noteTemplates;
  "lib/optionSets": typeof lib_optionSets;
  "lib/ours": typeof lib_ours;
  "lib/outboxGuards": typeof lib_outboxGuards;
  "lib/paymentLimits": typeof lib_paymentLimits;
  "lib/payments": typeof lib_payments;
  "lib/phone": typeof lib_phone;
  "lib/phoneContactsConfig": typeof lib_phoneContactsConfig;
  "lib/phoneState": typeof lib_phoneState;
  "lib/postcodes": typeof lib_postcodes;
  "lib/prices": typeof lib_prices;
  "lib/products": typeof lib_products;
  "lib/recipients": typeof lib_recipients;
  "lib/recurrence": typeof lib_recurrence;
  "lib/reportContext": typeof lib_reportContext;
  "lib/reportEmail": typeof lib_reportEmail;
  "lib/reportFacts": typeof lib_reportFacts;
  "lib/reportMarkup": typeof lib_reportMarkup;
  "lib/reportPeople": typeof lib_reportPeople;
  "lib/reportSearch": typeof lib_reportSearch;
  "lib/reviewPage": typeof lib_reviewPage;
  "lib/reviews": typeof lib_reviews;
  "lib/richText": typeof lib_richText;
  "lib/sendLimit": typeof lib_sendLimit;
  "lib/seriesStart": typeof lib_seriesStart;
  "lib/signatures": typeof lib_signatures;
  "lib/siteContact": typeof lib_siteContact;
  "lib/siteWork": typeof lib_siteWork;
  "lib/svix": typeof lib_svix;
  "lib/teamRelease": typeof lib_teamRelease;
  "lib/templateSnapshot": typeof lib_templateSnapshot;
  "lib/twoFactorSetup": typeof lib_twoFactorSetup;
  "lib/usualTreatment": typeof lib_usualTreatment;
  "lib/workOrder": typeof lib_workOrder;
  "lib/xeroConfig": typeof lib_xeroConfig;
  "lib/xeroContact": typeof lib_xeroContact;
  "lib/xeroCrypto": typeof lib_xeroCrypto;
  "lib/xeroHooks": typeof lib_xeroHooks;
  "lib/xeroHttp": typeof lib_xeroHttp;
  "lib/xeroMatch": typeof lib_xeroMatch;
  memberLicences: typeof memberLicences;
  memberships: typeof memberships;
  "migrations/accessV3": typeof migrations_accessV3;
  "migrations/activityTopicsV1": typeof migrations_activityTopicsV1;
  "migrations/archivedClientsToBinV1": typeof migrations_archivedClientsToBinV1;
  "migrations/clientNumbersV1": typeof migrations_clientNumbersV1;
  "migrations/jobStatusV1": typeof migrations_jobStatusV1;
  "migrations/letterheadPestM8V1": typeof migrations_letterheadPestM8V1;
  "migrations/memberColoursV1": typeof migrations_memberColoursV1;
  "migrations/notesV2": typeof migrations_notesV2;
  "migrations/paymentsFromV1": typeof migrations_paymentsFromV1;
  "migrations/propertyFixesV1": typeof migrations_propertyFixesV1;
  "migrations/recurringIntervalV1": typeof migrations_recurringIntervalV1;
  "migrations/reportSnapshotsV1": typeof migrations_reportSnapshotsV1;
  "migrations/reportsContract": typeof migrations_reportsContract;
  "migrations/reportsLibrary": typeof migrations_reportsLibrary;
  notes: typeof notes;
  notesSync: typeof notesSync;
  optionSets: typeof optionSets;
  payments: typeof payments;
  phoneContacts: typeof phoneContacts;
  phoneContactsHttp: typeof phoneContactsHttp;
  products: typeof products;
  properties: typeof properties;
  recurrences: typeof recurrences;
  reportAnnotations: typeof reportAnnotations;
  reportPdf: typeof reportPdf;
  reportPipeline: typeof reportPipeline;
  reports: typeof reports;
  reviews: typeof reviews;
  setupGuide: typeof setupGuide;
  snippets: typeof snippets;
  team: typeof team;
  teamJoins: typeof teamJoins;
  templateSettings: typeof templateSettings;
  twoStepAttempts: typeof twoStepAttempts;
  twoStepSetups: typeof twoStepSetups;
  views: typeof views;
  weather: typeof weather;
  xero: typeof xero;
  xeroCallback: typeof xeroCallback;
  xeroMatch: typeof xeroMatch;
  xeroSync: typeof xeroSync;
  xeroTokens: typeof xeroTokens;
  zoneWeeks: typeof zoneWeeks;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  betterAuth: import("@convex-dev/better-auth/_generated/component.js").ComponentApi<"betterAuth">;
  prosemirrorSync: import("@convex-dev/prosemirror-sync/_generated/component.js").ComponentApi<"prosemirrorSync">;
};
