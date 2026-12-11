import { Link } from "react-router-dom";

const UPDATED = "11 December 2026";

const sections = [
  {
    title: "1. About this policy",
    paragraphs: [
      "This Privacy Policy explains how ParaMetrics (the “Service”) handles information when you use our website, application, and connected business-management features. ParaMetrics is associated with Parasight Solutions. This policy covers the Google Business Profile features currently available and the Facebook Page reporting and post-management integration when enabled.",
      "Only connect business accounts that you own or are authorized to manage. A connection does not grant ParaMetrics permission to access accounts or information beyond the authorizations you approve through the provider.",
    ],
  },
  {
    title: "2. Information we handle",
    bullets: [
      "Account information: your application account details, sign-in identifiers, and account preferences.",
      "Connected account information: provider account identifiers, business/Page identifiers, permissions, connection status, and access credentials or tokens needed to make authorized API requests.",
      "Business content: post text, media references, publication status, scheduling details, and other content you choose to create or manage.",
      "Reporting information: business or Page performance metrics and insights made available by the connected platform, including the reporting period and account to which they relate.",
      "Operational information: connection, security, error, audit, and application activity records reasonably needed to operate and protect the Service.",
    ],
  },
  {
    title: "3. How we use the information",
    bullets: [
      "Authenticate you, maintain your account, and show the business profiles or Pages you are authorized to manage.",
      "Fetch authorized business insights and prepare dashboard views and reports.",
      "Create, retrieve, publish, update, or delete posts where the connected platform and granted permissions allow those actions.",
      "Schedule and process requested publishing tasks, resolve failures, and maintain accurate publication records.",
      "Protect accounts, investigate errors, enforce access restrictions, and respond to support and deletion requests.",
    ],
  },
  {
    title: "4. Facebook Page integration",
    paragraphs: [
      "When you choose to connect a Facebook account, Meta may ask you to authorize access to Pages you manage. Subject to the permissions granted and available APIs, ParaMetrics intends to use that access to show Page-level reporting data and to manage Page posts at your request. This includes reading permitted post information, creating or publishing content, updating supported fields, and deleting posts when Meta permits.",
      "We do not request access to private Facebook messages, friends lists, personal timelines, or advertising accounts as part of this initial Facebook Page reporting and post-management scope. If we add additional Meta features or categories of data, we will update this policy before using them.",
      "You can manage or revoke ParaMetrics' Meta access through your Facebook settings. Revoking provider access stops future authorized API access, but does not automatically erase every record previously stored within ParaMetrics; please also follow our data-deletion instructions.",
    ],
  },
  {
    title: "5. Google Business Profile and AI-assisted features",
    paragraphs: [
      "ParaMetrics also connects to Google Business Profile when authorized by you, for business-account selection, location management, posts, reviews, and reporting features available within the Service.",
      "Certain ParaMetrics features may use an external AI service to generate suggested business content from prompts or materials you provide. The use of AI-generated content must be reviewed by you before publication where the product provides an approval step. This policy does not authorize unrelated use of Meta Page data for AI training; any proposed future use would require a separate review and an updated disclosure.",
    ],
  },
  {
    title: "6. Service providers and data sharing",
    paragraphs: [
      "Information may be processed by infrastructure, database, authentication, storage, hosting, and other vendors that are necessary to provide the Service. Authorized requests also transmit relevant content and identifiers to Google or Meta to carry out actions you request.",
      "We do not make your connected business data publicly available merely because you connect a provider. Content you direct us to publish will, however, be visible according to the destination platform's publication settings. Each provider's own privacy terms govern information held by that provider.",
      "Information may also be disclosed where required by applicable law, to protect the Service against misuse, or as part of a lawful business transition subject to appropriate safeguards.",
    ],
  },
  {
    title: "7. Security and retention",
    paragraphs: [
      "We use access controls and technical safeguards designed to reduce unauthorized access. No online system can guarantee absolute security. Do not send passwords, access tokens, or private credentials in email support requests.",
      "Account, business, posting, and reporting records may remain available while your ParaMetrics account or connected configuration is in use. Operational records may be retained where reasonably necessary for security, legal obligations, auditability, disputes, or recovery. Exact retention periods depend on the record and applicable requirements; disconnecting a provider is not the same as requesting deletion of stored data.",
    ],
  },
  {
    title: "8. Your choices and requests",
    paragraphs: [
      "You can stop future provider access by revoking the applicable permissions in Google or Meta, and by using supported connection-management controls within ParaMetrics. You may request access to, correction of, or deletion of personal or connected-platform information, subject to identity verification and any lawful retention obligations.",
      "To request deletion of stored information, follow the steps on the User Data Deletion page. We may ask for enough information to confirm that you are authorized to make the request and identify the appropriate business account. We will review and respond to the request through the support channel.",
    ],
  },
  {
    title: "9. Cookies, changes, and contact",
    paragraphs: [
      "The application may use cookies or similar browser storage necessary for authentication, application sessions, and user preferences. We have not described optional advertising or analytics cookies here; any such technologies require separate disclosure and, where applicable, consent.",
      "We may update this policy when features, platform permissions, or legal requirements change. The effective date above will be updated when material changes are published.",
      "For privacy questions, contact ParaMetrics through Parasight Solutions at info@parasightsolutions.com. Please include the email associated with your ParaMetrics account but do not include passwords or access tokens.",
    ],
  },
];

export default function PrivacyPolicy() {
  return (
    <article className="mx-auto max-w-4xl">
      <div className="mb-8">
        <p className="text-sm font-semibold uppercase tracking-widest text-[#7851A9]">
          Legal &amp; privacy
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-gray-900 sm:text-4xl">
          Privacy Policy
        </h1>
        <p className="mt-3 text-sm text-gray-500">Last updated: {UPDATED}</p>
        <p className="mt-5 text-base leading-7 text-gray-700">
          We explain what ParaMetrics needs to manage your connected business
          accounts, generate reports, and perform requested posting actions.
        </p>
      </div>
      <div className="rounded-xl border border-gray-200 bg-white px-5 py-7 shadow-sm sm:px-9 sm:py-9">
        <div className="space-y-8">
          {sections.map(({ title, paragraphs, bullets }) => (
            <section key={title} className="space-y-3">
              <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
              {paragraphs?.map((paragraph) => (
                <p key={paragraph} className="text-sm leading-7 text-gray-700">
                  {paragraph}
                </p>
              ))}
              {bullets && (
                <ul className="list-disc space-y-2 pl-5 text-sm leading-7 text-gray-700">
                  {bullets.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
          <section className="rounded-lg bg-[#F7F5FC] p-4 text-sm leading-7 text-gray-700">
            <p>
              For the steps to disconnect Meta access and request deletion of
              information stored by ParaMetrics, see{" "}
              <Link
                className="font-semibold text-[#7851A9] underline underline-offset-2"
                to="/user-data"
              >
                User Data Deletion
              </Link>
              .
            </p>
            <p className="mt-2">
              Contact:{" "}
              <a
                className="font-semibold text-[#7851A9] underline underline-offset-2"
                href="mailto:info@parasightsolutions.com?subject=ParaMetrics%20Privacy%20Request"
              >
                info@parasightsolutions.com
              </a>
            </p>
          </section>
        </div>
      </div>
    </article>
  );
}
