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

const SHARE_SITE_URL = 'https://www.helmplanner.com';
const SHARE_POST_COPY =
  'Get more done and enjoy your evenings. Checking out Helm — a fast, offline-ready workspace across desktop, web & mobile that merges Google Calendar, Linear, Notion & Slack into one realistic daily timebox.';
const SHARE_REDDIT_TITLE =
  'Helm — Offline-ready daily workspace (Mac, Windows, Linux, Web & Mobile) that merges Google Calendar, Linear, Notion & Slack so you protect your evenings';

export function renderFounderSocialShareBlock(): string {
  const encodedUrl = encodeURIComponent(SHARE_SITE_URL);
  const encodedCopy = encodeURIComponent(SHARE_POST_COPY);
  const encodedCopyWithUrl = encodeURIComponent(`${SHARE_POST_COPY} ${SHARE_SITE_URL}`);
  const encodedRedditTitle = encodeURIComponent(SHARE_REDDIT_TITLE);
  const fullCopyText = escapeHtml(`${SHARE_POST_COPY} ${SHARE_SITE_URL}`);

  return `<div class="founder-share-block">
              <span class="founder-share-label" id="founder-share-heading">Share on social media</span>
              <div class="social-share-buttons" role="group" aria-labelledby="founder-share-heading">
                <a
                  href="https://x.com/intent/post?text=${encodedCopy}&amp;url=${encodedUrl}"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="social-share-btn"
                  aria-label="Share Helm on X"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"></path>
                  </svg>
                  <span>X</span>
                </a>
                <a
                  href="https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="social-share-btn"
                  aria-label="Share Helm on LinkedIn"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 1 1 0-4.124 2.062 2.062 0 0 1 0 4.124zM7.119 20.452H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"></path>
                  </svg>
                  <span>LinkedIn</span>
                </a>
                <a
                  href="https://www.reddit.com/submit?url=${encodedUrl}&amp;title=${encodedRedditTitle}"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="social-share-btn"
                  aria-label="Share Helm on Reddit"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M12 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0zm5.01 4.744c.688 0 1.25.561 1.25 1.249a1.25 1.25 0 0 1-2.498.056l-2.597-.547-.8 3.747c1.824.07 3.48.632 4.674 1.488.308-.309.73-.491 1.207-.491.968 0 1.754.786 1.754 1.754 0 .716-.435 1.333-1.01 1.614a3.111 3.111 0 0 1 .042.52c0 2.694-3.13 4.87-7.004 4.87-3.874 0-7.004-2.176-7.004-4.87 0-.183.015-.366.043-.534A1.748 1.748 0 0 1 4.028 12c0-.968.786-1.754 1.754-1.754.463 0 .898.196 1.207.49 1.207-.883 2.878-1.43 4.744-1.487l.885-4.182a.342.342 0 0 1 .14-.197.35.35 0 0 1 .238-.042l2.906.617a1.214 1.214 0 0 1 1.108-.701zM9.25 12C8.561 12 8 12.562 8 13.25c0 .687.561 1.248 1.25 1.248.687 0 1.248-.561 1.248-1.249 0-.688-.561-1.249-1.249-1.249zm5.5 0c-.687 0-1.248.561-1.248 1.25 0 .687.561 1.248 1.249 1.248.688 0 1.249-.561 1.249-1.249 0-.687-.562-1.249-1.25-1.249zm-5.466 3.99a.327.327 0 0 0-.231.094.33.33 0 0 0 0 .463c.842.842 2.484.913 2.961.913.477 0 2.105-.056 2.961-.913a.361.361 0 0 0 .029-.463.33.33 0 0 0-.464 0c-.547.533-1.684.73-2.512.73-.828 0-1.979-.196-2.512-.73a.326.326 0 0 0-.232-.095z"></path>
                  </svg>
                  <span>Reddit</span>
                </a>
                <a
                  href="https://bsky.app/intent/compose?text=${encodedCopyWithUrl}"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="social-share-btn"
                  aria-label="Share Helm on Bluesky"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M12 10.8c-1.087-2.114-4.046-6.053-6.798-7.995C2.566.944 1.561 1.266.902 1.565.139 1.908 0 3.08 0 3.768c0 .69.378 5.65.624 6.479.815 2.736 3.713 3.66 6.383 3.364.136-.02.275-.039.415-.056-.138.022-.276.04-.415.056-3.912.58-7.387 2.005-2.83 7.078 5.013 5.19 6.87-1.113 7.823-4.308.953 3.195 2.05 9.271 7.733 4.308 4.267-4.308 1.172-6.498-2.74-7.078a8.741 8.741 0 0 1-.415-.056c.14.017.279.036.415.056 2.67.297 5.568-.628 6.383-3.364.246-.828.624-5.79.624-6.478 0-.69-.139-1.861-.902-2.206-.659-.298-1.664-.62-4.3 1.24C16.046 4.748 13.087 8.687 12 10.8Z"></path>
                  </svg>
                  <span>Bluesky</span>
                </a>
                <a
                  href="https://www.threads.net/intent/post?text=${encodedCopyWithUrl}"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="social-share-btn"
                  aria-label="Share Helm on Threads"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M12.186 24h-.007c-3.581-.024-6.334-1.205-8.184-3.509C2.35 18.44 1.5 15.586 1.472 12.01v-.017c.03-3.579.879-6.43 2.525-8.482C5.845 1.205 8.6.024 12.18 0h.014c2.746.02 5.043.725 6.826 2.098 1.677 1.29 2.858 3.13 3.509 5.467l-2.04.569c-1.104-3.96-3.898-5.984-8.304-6.015-2.91.022-5.11.936-6.54 2.717C4.307 6.504 3.616 8.914 3.59 12c.025 3.086.718 5.496 2.057 7.164 1.432 1.781 3.632 2.695 6.54 2.717 2.623-.02 4.358-.631 5.8-2.045 1.647-1.613 1.618-3.593 1.09-4.798-.31-.71-.873-1.3-1.634-1.75-.192 1.352-.622 2.446-1.284 3.272-.886 1.102-2.14 1.704-3.73 1.79-1.202.065-2.361-.218-3.259-.801-1.063-.689-1.685-1.74-1.752-2.96-.065-1.187.408-2.26 1.332-3.023.88-.726 2.106-1.132 3.546-1.176 1.016-.031 1.958.08 2.815.329-.08-.846-.34-1.503-.775-1.957-.515-.538-1.318-.815-2.387-.824h-.033c-.863 0-2.02.244-2.765 1.37l-1.768-1.169C8.268 7.058 9.992 6.4 11.95 6.4h.05c1.662.014 2.976.489 3.904 1.412.852.847 1.332 2.057 1.428 3.598.48.208.922.456 1.318.744 1.158.842 1.946 1.964 2.279 3.245.512 1.968-.055 4.39-2.068 6.364-1.825 1.789-4.104 2.212-6.675 2.237Zm.176-8.46c-1.055.032-1.868.288-2.352.688-.408.337-.595.758-.571 1.287.037.705.637 1.44 2.176 1.356 1.032-.056 1.81-.428 2.38-1.138.396-.494.682-1.156.854-1.976a7.83 7.83 0 0 0-2.487-.217Z"></path>
                  </svg>
                  <span>Threads</span>
                </a>
                <a
                  href="https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="social-share-btn"
                  aria-label="Share Helm on Facebook"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"></path>
                  </svg>
                  <span>Facebook</span>
                </a>
                <span class="share-copy-wrap">
                  <button
                    type="button"
                    class="social-share-btn social-share-copy-btn"
                    command="--copy"
                    commandfor="founder-share-copy-text"
                  >
                    <svg class="copy-icon-default" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                    </svg>
                    <svg class="copy-icon-done" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <polyline points="20 6 9 17 4 12"></polyline>
                    </svg>
                    <span>Copy post</span>
                  </button>
                  <span class="share-copy-tip" role="status"></span>
                </span>
                <span id="founder-share-copy-text" class="sr-only">${fullCopyText}</span>
              </div>
            </div>`;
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

    return `<section id="social-proof" class="lp-section cv-auto" aria-labelledby="social-proof-heading">
      <div class="container">
        <div class="section-header centered">
          <span class="section-eyebrow">Early adopters</span>
          <h2 id="social-proof-heading" class="editorial-heading">From people shipping in <span class="text-gold-fade">Helm.</span></h2>
          <p>Real stories shared by people running their workday in Helm.</p>
        </div>

        <div class="testimonials-grid${gridVariantClass}">
${cardsHtml}
        </div>
      </div>
    </section>`;
  }

  return `<section id="social-proof" class="lp-section cv-auto" aria-labelledby="social-proof-heading">
      <div class="container">
        <article class="founder-note-card">
          <div class="founder-note-header">
            <span class="section-eyebrow">Founder Note</span>
            <h2 id="social-proof-heading" class="editorial-heading">Why we built Helm. <span class="text-gold-fade">Built to protect 5pm.</span></h2>
          </div>

          <div class="founder-note-body">
            <p>
              Most daily tools either feel like a second job to maintain or charge $20+/mo for a cloud-locked
              wrapper around a browser tab. Helm started from a simpler goal: keep your real tasks, time blocks, and
              gentle focus protection in one fast, offline-ready workspace so you can finish meaningful work and enjoy
              your evenings.
            </p>
            <p>
              Your plans stay local on your device by default, AI is completely optional (connect
              Gemini, Claude, or ChatGPT only if you want it), and we will never invent star ratings or user numbers to
              fill this space. As early-access builders share how Helm fits their days, their own words will live right
              here.
            </p>
          </div>

          <footer class="founder-note-footer">
            <div class="founder-note-byline">
              <strong>Charles Douglas-Osborn</strong>
              <span>Founder, Helm</span>
            </div>
            ${renderFounderSocialShareBlock()}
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
