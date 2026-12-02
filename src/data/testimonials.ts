export interface Testimonial {
  quote: string;
  authorName: string;
  role: string;
  company: string;
}

/**
 * Verified customer testimonials for the homepage Social Proof section.
 * Intentionally left empty by default so zero fabricated quotes, ratings,
 * or user counts appear live. When empty, the homepage renders the grounded
 * Founder Note block instead.
 */
export const testimonials: Testimonial[] = [];

export const SOCIAL_PROOF_START_MARKER = '<!-- @social-proof:start -->';
export const SOCIAL_PROOF_END_MARKER = '<!-- @social-proof:end -->';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatRoleAndCompany(role: string, company: string): string {
  const safeRole = escapeHtml(role.trim());
  const safeCompany = escapeHtml(company.trim());
  if (safeRole && safeCompany) {
    return `${safeRole} &middot; ${safeCompany}`;
  }
  return safeRole || safeCompany;
}

export function renderSocialProofSection(items: readonly Testimonial[] = testimonials): string {
  if (items.length > 0) {
    const gridVariantClass =
      items.length === 2 || (items.length > 2 && items.length % 3 !== 0 && items.length % 2 === 0)
        ? ' testimonials-grid--2'
        : '';

    const cardsHtml = items
      .map((item) => {
        const metaLine = formatRoleAndCompany(item.role, item.company);
        return `          <figure class="testimonial-card">
            <blockquote class="testimonial-quote">
              <p>&ldquo;${escapeHtml(item.quote.trim())}&rdquo;</p>
            </blockquote>
            <figcaption class="testimonial-meta">
              <strong class="testimonial-author">${escapeHtml(item.authorName.trim())}</strong>
              ${metaLine ? `<span class="testimonial-role">${metaLine}</span>` : ''}
            </figcaption>
          </figure>`;
      })
      .join('\n');

    return `<section id="social-proof" class="section section-alt cv-auto" aria-labelledby="social-proof-heading">
      <div class="container">
        <div class="section-header centered">
          <span class="section-eyebrow">Early adopters</span>
          <h2 id="social-proof-heading" class="editorial-heading">From people shipping in Helm.</h2>
          <p>Real stories shared by people running their workday in Helm.</p>
        </div>

        <div class="testimonials-grid${gridVariantClass}">
${cardsHtml}
        </div>
      </div>
    </section>`;
  }

  return `<section id="social-proof" class="section section-alt cv-auto" aria-labelledby="social-proof-heading">
      <div class="container">
        <article class="founder-note-card">
          <div class="founder-note-header">
            <span class="section-eyebrow">Founder Note</span>
            <h2 id="social-proof-heading" class="editorial-heading">Why we built Helm.</h2>
          </div>

          <div class="founder-note-body">
            <p>
              Most daily planners either feel like a second job to maintain or charge $20+/mo for a cloud-locked
              wrapper around a browser tab. Helm started from a simpler goal: keep your real tasks, time blocks, and
              gentle focus protection in one fast, local-first desktop app so you can finish meaningful work and close
              your laptop at 5pm.
            </p>
            <p>
              Your plans live in local SQLite on your machine by default, you supply your own AI key if you want AI at
              all, and we will never invent star ratings or user numbers to fill this space. As early-access builders
              share how Helm fits their days, their own words will live right here.
            </p>
          </div>

          <footer class="founder-note-footer">
            <div class="founder-note-byline">
              <strong>Charles Douglas-Osborn</strong>
              <span>Founder, Helm</span>
            </div>
            <a href="mailto:support@helmplanner.com?subject=Helm%20Early-Access%20Story" class="founder-feedback-link">
              Share feedback or early-access story &rarr;
            </a>
          </footer>
        </article>
      </div>
    </section>`;
}

export function injectSocialProofHtml(
  html: string,
  items: readonly Testimonial[] = testimonials,
): string {
  const startIndex = html.indexOf(SOCIAL_PROOF_START_MARKER);
  const endIndex = html.indexOf(SOCIAL_PROOF_END_MARKER);
  if (startIndex === -1 || endIndex === -1 || endIndex < startIndex) {
    return html;
  }

  const before = html.slice(0, startIndex + SOCIAL_PROOF_START_MARKER.length);
  const after = html.slice(endIndex);
  return `${before}\n    ${renderSocialProofSection(items)}\n    ${after}`;
}
