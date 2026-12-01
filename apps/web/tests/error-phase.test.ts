import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/api';
import { describeFailure } from '../src/error-phase';

describe('错误转界面文案', () => {
  it('服务未启动时（非 ApiError 的网络错误）给出可操作的说明', () => {
    // 回归：refresh 的 catch 只处理 ApiError，TypeError('fetch failed') 被静默吞掉，
    // 界面只显示空列表，用户以为数据丢了。
    const view = describeFailure(new TypeError('fetch failed'));

    expect(view.message).toContain('无法连接本地服务');
    expect(view.hint).toBeTruthy();
  });

  it('普通异常不被误报成「连接失败」', () => {
    const view = describeFailure(new Error('boom'));
    expect(view.message).toBe('操作失败，请重试。');
    expect(view.message).not.toContain('无法连接');
  });

  it('ApiError 保留服务端 hint 与路径', () => {
    const error = new ApiError(500, 'OPEN_FAILED', '无法打开系统窗口。', {
      hint: '请手动打开下方路径。',
      details: { path: 'C:/wiki' },
    });
    expect(describeFailure(error)).toEqual({
      message: '无法打开系统窗口。',
      hint: '请手动打开下方路径。',
      detail: 'C:/wiki',
    });
  });

  it('PLAN_STALE 覆盖服务端 hint，保持原有引导', () => {
    const error = new ApiError(409, 'PLAN_STALE', '文件在预览之后又被修改过。', { hint: '服务端提示' });
    expect(describeFailure(error).hint).toBe('请重新预览变更后再应用。');
  });

  it('没有 hint/details 时不捏造字段', () => {
    const error = new ApiError(404, 'NOT_FOUND', '请求的内容不存在。');
    const view = describeFailure(error);
    expect(view.hint).toBeUndefined();
    expect(view.detail).toBeUndefined();
  });
});
