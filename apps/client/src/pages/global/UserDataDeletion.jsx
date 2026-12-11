import { Link } from "react-router-dom";

import CustomButton from "../../components/ui/CustomButton";

const UPDATED = "11 December 2026";

export default function UserDataDeletion() {
  return (
    <article className="mx-auto max-w-4xl">
      <div className="mb-8">
        <p className="text-sm font-semibold uppercase tracking-widest text-[#7851A9]">
          Privacy controls
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-gray-900 sm:text-4xl">
          User Data Deletion
        </h1>
        <p className="mt-3 text-sm text-gray-500">Last updated: {UPDATED}</p>
        <p className="mt-5 text-base leading-7 text-gray-700">
          You can withdraw a connected platform's access and separately request
          deletion of information held by ParaMetrics. The steps below apply to
          Facebook Page data as well as other connected business information.
        </p>
      </div>
      <div className="space-y-6 rounded-xl border border-gray-200 bg-white px-5 py-7 shadow-sm sm:px-9 sm:py-9">
        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-gray-900">
            1. Stop future access to Facebook data
          </h2>
          <p className="text-sm leading-7 text-gray-700">
            In Facebook, open Settings and find the Apps and Websites area (the
            exact labels can vary). Locate ParaMetrics, review its permissions,
            and remove its access if you no longer want the app connected. You
            can also contact us to request disconnection assistance.
            Disconnecting or removing Meta authorization stops future API access
            with that authorization, but does not itself constitute a request to
            erase data ParaMetrics previously stored.
          </p>
          <p className="text-sm leading-7 text-gray-700">
            If you have a Google Business Profile connected, you can also manage
            that connection through ParaMetrics' Integrations page or your
            Google account's third-party access controls.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-gray-900">
            2. Request deletion of data stored by ParaMetrics
          </h2>
          <p className="text-sm leading-7 text-gray-700">
            Send a deletion request to{" "}
            <a
              className="font-semibold text-[#7851A9] underline underline-offset-2"
              href="mailto:info@parasightsolutions.com?subject=ParaMetrics%20Data%20Deletion%20Request"
            >
              info@parasightsolutions.com
            </a>{" "}
            using the subject <strong>ParaMetrics Data Deletion Request</strong>
            .
          </p>
          <p className="text-sm leading-7 text-gray-700">Please include:</p>
          <ul className="list-disc space-y-2 pl-5 text-sm leading-7 text-gray-700">
            <li>The email address associated with your ParaMetrics account.</li>
            <li>
              Whether your request concerns your entire ParaMetrics account, a
              connected Facebook Page, a Google business account, or specific
              records.
            </li>
            <li>
              The relevant Page or business name, and provider account or Page
              ID if you know it.
            </li>
            <li>A brief description of the information you want deleted.</li>
          </ul>
          <p className="text-sm leading-7 text-gray-700">
            <strong>Do not send</strong> passwords, OAuth tokens, private keys,
            or identity documents in your initial message.
          </p>

          <CustomButton
            name="Email a deletion request"
            onClick={() =>
              (window.location.href =
                "mailto:info@parasightsolutions.com?subject=ParaMetrics%20Data%20Deletion%20Request")
            }
          />
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-gray-900">
            3. Verification and handling
          </h2>
          <p className="text-sm leading-7 text-gray-700">
            We will review your request and may contact you through the
            ParaMetrics account's verified contact channel to confirm that you
            are authorized to request deletion. Once verified, the request will
            be assessed against the records held for the identified account or
            business connection. We will respond with the outcome and explain if
            any records must be retained for legal, security, fraud-prevention,
            or dispute-resolution reasons.
          </p>
          <p className="text-sm leading-7 text-gray-700">
            Deleting ParaMetrics-held information does not automatically remove
            content from Facebook, Google, or another provider. If you want
            posts removed from a provider, specify that separately and use the
            provider's own content-management controls where appropriate.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-gray-900">
            4. What this process covers
          </h2>
          <ul className="list-disc space-y-2 pl-5 text-sm leading-7 text-gray-700">
            <li>
              Connected account and Page identifiers associated with your
              request.
            </li>
            <li>
              Stored business reporting information obtained through authorized
              API access.
            </li>
            <li>
              Stored drafts, posting records, content references, and relevant
              integration configuration, where deletion is permitted.
            </li>
            <li>
              Other account-related personal information you identify in your
              request, subject to applicable legal obligations.
            </li>
          </ul>
          <p className="text-sm leading-7 text-gray-700">
            This page describes a contact-based deletion request process; it is
            not an automated data-deletion callback or an instant self-service
            deletion tool.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-gray-900">
            5. More information
          </h2>
          <p className="text-sm leading-7 text-gray-700">
            For details about what ParaMetrics collects, why it is used, and how
            provider connections work, see our{" "}
            <Link
              to="/privacy-policy"
              className="font-semibold text-[#7851A9] underline underline-offset-2"
            >
              Privacy Policy
            </Link>
            . For usage requirements, see our{" "}
            <Link
              to="/terms-of-service"
              className="font-semibold text-[#7851A9] underline underline-offset-2"
            >
              Terms of Service
            </Link>
            .
          </p>
        </section>

        <div className="rounded-lg bg-[#F7F5FC] p-4 text-sm leading-7 text-gray-700">
          <p className="font-semibold text-gray-900">Request assistance</p>
          <p>
            Contact:{" "}
            <a
              href="mailto:info@parasightsolutions.com?subject=ParaMetrics%20Data%20Deletion%20Request"
              className="font-semibold text-[#7851A9] underline underline-offset-2"
            >
              info@parasightsolutions.com
            </a>
          </p>
          <p className="mt-1">
            We will not ask you to send your Facebook password or access token
            by email.
          </p>
        </div>
      </div>
    </article>
  );
}
