import { emitServiceTrace, requestData } from './http.js';

const requestFeedback = (path, options) => requestData('feedback-review-service', path, options);

export async function fetchReviewSummaries(restaurantIds, signal) {
  if (!restaurantIds?.length) return { ok: true, data: {} };
  const res = await requestFeedback('/api/v1/reviews/summaries', {
    method: 'POST',
    body: { restaurant_ids: restaurantIds },
    signal
  });
  if (res.ok) {
    emitServiceTrace('feedback-review-service', 'POST /api/v1/reviews/summaries', `Đồng bộ đánh giá cho ${restaurantIds.length} quán`);
  }
  return res;
}

export async function fetchRestaurantReviews(restaurantId, signal) {
  return requestFeedback(`/api/v1/restaurants/${encodeURIComponent(restaurantId)}/reviews`, { signal });
}

export async function submitReviewApi(restaurantId, { rating, body }) {
  const res = await requestFeedback(`/api/v1/restaurants/${encodeURIComponent(restaurantId)}/reviews`, {
    method: 'POST',
    body: { rating: Number(rating), body }
  });
  if (res.ok) {
    emitServiceTrace('feedback-review-service', `POST /api/v1/restaurants/${restaurantId.slice(-6)}/reviews`, `Gửi REVIEW (${rating}★)`);
  }
  return res;
}

export async function submitPriceReportApi(restaurantId, { menuItemId, observedPrice, evidenceUri, comment }) {
  const res = await requestFeedback('/api/v1/price-reports', {
    method: 'POST',
    body: {
      restaurant_id: restaurantId,
      menu_item_id: menuItemId,
      observed_price: observedPrice !== '' && observedPrice !== null && observedPrice !== undefined ? Number(observedPrice) : null,
      evidence_uri: evidenceUri || null,
      comment: comment || ''
    }
  });
  if (res.ok) {
    emitServiceTrace('feedback-review-service', 'POST /api/v1/price-reports', `[${res.data.report_type}] chờ xác minh`);
  }
  return res;
}

export async function submitContributionApi({ contributionType, restaurantId = null, evidenceUri = null, payloadObj = {} }) {
  const res = await requestFeedback('/api/v1/contributions', {
    method: 'POST',
    body: {
      contribution_type: contributionType,
      restaurant_id: restaurantId || null,
      evidence_uri: evidenceUri || null,
      payload: payloadObj
    }
  });
  if (res.ok) {
    emitServiceTrace('feedback-review-service', 'POST /api/v1/contributions', `Gửi CONTRIBUTION [${contributionType}] (PENDING)`);
  }
  return res;
}

export async function fetchAdminModerationData(scope = 'assigned') {
  const list = async (path) => {
    const rows = [];
    const limit = 100;
    while (true) {
      const result = await requestFeedback(`${path}?${new URLSearchParams({ scope, limit, offset: rows.length })}`);
      if (!result.ok) return result;
      rows.push(...result.data);
      if (result.data.length < limit) return { ok: true, data: rows };
    }
  };
  const [reports, contribs, audits] = await Promise.all([
    list('/api/v1/price-reports'),
    list('/api/v1/contributions'),
    requestFeedback('/api/v1/audit-events')
  ]);
  return { priceReports: reports, contributions: contribs, auditEvents: audits };
}

export function fetchOwnerReports({ status = 'PENDING', limit = 20, offset = 0 } = {}) {
  return requestFeedback(`/api/v1/owner/reports?${new URLSearchParams({ status, limit, offset })}`);
}

export async function verifyPriceReportApi(reportId, verifiedPrice = null, { reviewNote = '', clearToNoPrice = false, portal = 'admin' } = {}) {
  const res = await requestFeedback(`/api/v1/price-reports/${encodeURIComponent(reportId)}/verify?portal=${portal}`, {
    method: 'POST',
    body: {
      verified_price: verifiedPrice !== null && verifiedPrice !== '' ? Number(verifiedPrice) : null,
      clear_to_no_price: Boolean(clearToNoPrice),
      review_note: reviewNote
    }
  });
  return res;
}

export async function rejectPriceReportApi(reportId, reviewNote = '', portal = 'admin') {
  return requestFeedback(`/api/v1/price-reports/${encodeURIComponent(reportId)}/reject?portal=${portal}`, {
    method: 'POST',
    body: { review_note: reviewNote }
  });
}

export async function reviewContributionApi(contribId, { decision = 'APPROVED', reviewNote = '', editedData = {}, portal = 'admin' } = {}) {
  const action = decision === 'REJECTED' ? 'reject' : 'approve';
  const res = await requestFeedback(`/api/v1/contributions/${encodeURIComponent(contribId)}/${action}?portal=${portal}`, {
    method: 'POST',
    body: { review_note: reviewNote, edited_data: editedData }
  });
  return res;
}
