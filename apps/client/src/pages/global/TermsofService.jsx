import { Link } from "react-router-dom";

const UPDATED = "11 December 2026";
const sections = [
  {
    title: "1. Acceptance and service",
    paragraphs: [
      "These Terms of Service (“Terms”) govern your use of ParaMetrics, a business-presence management application associated with Parasight Solutions. By creating or using a ParaMetrics account, you agree to these Terms. If you use ParaMetrics for an organization, you represent that you are authorized to accept these Terms on its behalf.",
      "The Service currently provides connected business account and location management, posting, review and reporting workflows. Facebook Page reporting and post-management features are planned and will be available only when enabled and when relevant Meta permissions are granted. Features may change as the Service develops.",
    ],
  },
  {
    title: "2. Eligibility and account security",
    paragraphs: [
      "You are responsible for providing accurate account information, protecting your credentials, and promptly informing us if you suspect unauthorized use. You must be permitted to manage the Google Business Profiles, Facebook Pages, or other resources you connect.",
      "You remain responsible for actions taken through your account and for ensuring that your team members have the authority required to manage the connected business resources.",
    ],
  },
  {
    title: "3. Connecting third-party business accounts",
    paragraphs: [
      "You authorize ParaMetrics to request and use the provider permissions you approve to perform the tasks you initiate. Connecting an account does not transfer ownership of that account or its content to ParaMetrics.",
      "Google and Meta are independent third-party platforms. Their API permissions, service conditions, content rules, rate limits, and availability apply in addition to these Terms. ParaMetrics cannot guarantee that a provider will approve an integration, accept a post, expose a particular metric, or continue offering an API feature.",
      "You can revoke provider permissions through that provider's account settings. Where supported, you may also disconnect an integration inside ParaMetrics. Revocation or disconnect may stop scheduled or background operations for that connection.",
    ],
  },
  {
    title: "4. Content and posting",
    paragraphs: [
      "You retain responsibility for business information, text, images, media, links, and other material you submit. You grant ParaMetrics the limited permission necessary to store, process, display, and send that material to the selected destination platform in order to perform your requested actions.",
      "You are responsible for verifying the accuracy, legality, ownership, and publication rights of your posts and media. You must not use ParaMetrics to publish deceptive, unlawful, infringing, malicious, or otherwise prohibited content.",
      "Scheduled publishing is dependent on provider availability, network connectivity, permissions, and queue processing. We make reasonable efforts to execute requested actions, but a selected publishing time is not a guaranteed delivery or publication deadline. Editing and deletion actions are also subject to the destination platform's capabilities.",
    ],
  },
  {
    title: "5. Reports, metrics, and AI content",
    paragraphs: [
      "Reports and charts are based on information returned by connected platforms and may differ from what you see in the native provider interface due to refresh delays, metric definitions, provider revisions, or incomplete access. Reports are provided for business analysis and should be validated before making material decisions.",
      "AI-assisted suggestions, where enabled, are generated content rather than verified facts. Review suggestions for accuracy, rights, and policy compliance before publishing. ParaMetrics does not guarantee that AI-generated content is original, accurate, or appropriate for every business.",
    ],
  },
  {
    title: "6. Acceptable use",
    bullets: [
      "Do not access or manage any third-party account without permission from its owner.",
      "Do not attempt to bypass authentication, access controls, provider rate limits, or security restrictions.",
      "Do not upload malicious code or use the Service to distribute spam, harassment, unlawful content, or material that violates provider policies.",
      "Do not interfere with the operation of ParaMetrics or the accounts of other users.",
      "Do not scrape, export, or repurpose provider information beyond what the provider allows.",
    ],
  },
  {
    title: "7. Availability, changes, and suspension",
    paragraphs: [
      "Features may be changed, limited, suspended, or discontinued when necessary for maintenance, security, legal compliance, provider restrictions, or technical reasons. We may restrict access when we reasonably identify misuse or risks to the Service or other users.",
      "If subscriptions or paid plans are introduced or offered, applicable pricing, billing periods, renewals, cancellations, and refunds should be presented separately before purchase. These Terms alone do not establish a paid subscription or an automatic renewal.",
    ],
  },
  {
    title: "8. Intellectual property",
    paragraphs: [
      "ParaMetrics' software, design, and other service materials are protected by applicable intellectual-property laws. We grant you a limited right to use the Service according to these Terms. Your own business content remains yours, subject to the rights you grant the third-party destinations where you choose to publish it.",
    ],
  },
  {
    title: "9. Disclaimers and responsibility",
    paragraphs: [
      "The Service is provided on an as-available basis. To the extent permitted by applicable law, we do not guarantee uninterrupted service, error-free integrations, continuous third-party API access, or particular business results.",
      "Nothing in these Terms excludes rights or liabilities that cannot legally be excluded. Any limitations of liability, formal dispute procedures, or governing-law provisions should be finalized with legal counsel before these Terms are used as a binding commercial contract.",
    ],
  },
  {
    title: "10. Privacy, deletion, and contact",
    paragraphs: [
      "Our Privacy Policy explains how information is handled. Requests to delete ParaMetrics-held personal or connected-platform data should follow the User Data Deletion instructions. Removing a published post from a third-party platform and deleting ParaMetrics' stored records are separate actions.",
      "We may revise these Terms as the Service or its integrations change. The last-updated date above identifies this version. For questions, contact info@parasightsolutions.com.",
    ],
  },
];

export default function TermsofService() {
  return (
    <article className="mx-auto max-w-4xl">
      <div className="mb-8">
        <p className="text-sm font-semibold uppercase tracking-widest text-[#7851A9]">
          Legal information
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-gray-900 sm:text-4xl">
          Terms of Service
        </h1>
        <p className="mt-3 text-sm text-gray-500">Last updated: {UPDATED}</p>
        <p className="mt-5 text-base leading-7 text-gray-700">
          These terms explain the responsibilities and limitations that apply
          when you use ParaMetrics to manage connected business accounts.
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
          <div className="rounded-lg bg-[#F7F5FC] p-4 text-sm leading-7 text-gray-700">
            <p>
              Related information:{" "}
              <Link
                to="/privacy-policy"
                className="font-semibold text-[#7851A9] underline underline-offset-2"
              >
                Privacy Policy
              </Link>{" "}
              and{" "}
              <Link
                to="/user-data"
                className="font-semibold text-[#7851A9] underline underline-offset-2"
              >
                User Data Deletion
              </Link>
              .
            </p>
            <p className="mt-2">
              Questions?{" "}
              <a
                href="mailto:info@parasightsolutions.com?subject=ParaMetrics%20Terms%20Enquiry"
                className="font-semibold text-[#7851A9] underline underline-offset-2"
              >
                info@parasightsolutions.com
              </a>
            </p>
          </div>
        </div>
      </div>
    </article>
  );
}
