import { DomainError } from '../common/domain-error';

export type ProviderOperation = 'TEXT' | 'VISION' | 'IMAGE';

interface ProviderFailure {
  operation: ProviderOperation;
  status: number;
  providerCode?: string;
  providerMessage?: string;
}

function normalized(value?: string) {
  return value?.trim().toLowerCase() ?? '';
}

export function providerError(input: ProviderFailure): DomainError {
  const detail = `${normalized(input.providerCode)} ${normalized(input.providerMessage)}`;
  const image = input.operation === 'IMAGE';
  const prefix = image
    ? '生图模型'
    : input.operation === 'VISION'
      ? '视觉模型'
      : '文本模型';

  if (
    /datainspectionfailed|inappropriate|content.?policy|content.?filter|sensitive|moderation|unsafe/.test(
      detail,
    )
  ) {
    return new DomainError(
      image ? 'IMAGE_CONTENT_REJECTED' : 'MODEL_CONTENT_REJECTED',
      `${prefix}的内容审核未通过。请调整提示词或更换图片后重试。`,
      422,
    );
  }
  if (
    /insufficient.?quota|quota.?exceeded|balance|arrear|credit/.test(detail)
  ) {
    return new DomainError(
      image ? 'IMAGE_MODEL_QUOTA_EXHAUSTED' : 'MODEL_QUOTA_EXHAUSTED',
      `${prefix}账户额度不足或已欠费，请检查服务商账户余额。`,
      402,
    );
  }
  if (
    /model.?not.?found|modelnotfound|invalid.?model|no such model/.test(detail)
  ) {
    return new DomainError(
      image ? 'IMAGE_MODEL_NOT_FOUND' : 'MODEL_NOT_FOUND',
      `找不到配置的${prefix}，请检查模型名称。`,
      400,
    );
  }
  if (
    input.status === 401 ||
    (input.status === 403 &&
      /api.?key|unauthori|forbidden|access.?denied/.test(detail))
  ) {
    return new DomainError(
      image ? 'IMAGE_INVALID_API_KEY' : 'INVALID_API_KEY',
      `${prefix}鉴权失败，请检查 API Key 和账户权限。`,
      401,
    );
  }
  if (input.status === 429 || /rate.?limit|too many requests/.test(detail)) {
    return new DomainError(
      image ? 'IMAGE_MODEL_RATE_LIMITED' : 'MODEL_RATE_LIMITED',
      `${prefix}请求过于频繁，请稍后重试。`,
      429,
    );
  }
  if (input.status === 404) {
    return new DomainError(
      image ? 'IMAGE_MODEL_ENDPOINT_NOT_FOUND' : 'MODEL_ENDPOINT_NOT_FOUND',
      `${prefix}接口地址不存在，请检查 Base URL 是否与接口格式匹配。`,
      400,
    );
  }
  if (input.status >= 500) {
    return new DomainError(
      image ? 'IMAGE_MODEL_UNAVAILABLE' : 'MODEL_UNAVAILABLE',
      `${prefix}服务暂时不可用，请稍后重试。`,
      503,
    );
  }
  return new DomainError(
    image ? 'IMAGE_MODEL_REQUEST_FAILED' : 'MODEL_REQUEST_FAILED',
    `${prefix}拒绝了请求（HTTP ${input.status}）。请检查模型配置和输入内容。`,
    400,
  );
}
