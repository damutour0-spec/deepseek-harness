import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ConnectorStudio } from '../ConnectorStudio';
import { connectorApi } from '../connectorApi';
import { useConnectorStore } from '../connectorStore';
import { connectorInitial } from '../defaults';
import type { Connector } from '../types';

vi.mock('../connectorApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../connectorApi')>();
  return {
    ...actual,
    connectorApi: {
      list: vi.fn(),
      getById: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      testConnection: vi.fn(),
      metadataSync: vi.fn(),
      getMetadataSnapshots: vi.fn(),
      getSnapshot: vi.fn(),
      getMetadataDiff: vi.fn(),
      healthCheck: vi.fn(),
      getHealthHistory: vi.fn(),
      getProposals: vi.fn(),
      getProposal: vi.fn(),
      approveProposal: vi.fn(),
      rejectProposal: vi.fn(),
    },
  };
});

const api = vi.mocked(connectorApi, true);
const DRAFT_ID = 'draft.1794983043935';

function notFoundError() {
  return Object.assign(new Error('connector not found'), { code: 'CONNECTOR_NOT_FOUND' });
}

function makeConnector(overrides: Partial<Connector> = {}): Connector {
  return {
    id: 'connector.ERP数据库',
    name: 'ERP数据库',
    type: 'postgresql',
    endpoint: null,
    databaseConfig: { host: '', port: 5432, database: '', username: '', ssl: false },
    authType: 'none',
    secretRef: null,
    description: '',
    tenantId: 'default',
    connectorVersion: '0.0.0',
    config: {},
    status: 'unknown',
    lastSyncAt: null,
    syncStatus: 'never',
    draftId: DRAFT_ID,
    createdBy: 'dev',
    createdAt: '2026-11-18T06:24:03.935Z',
    updatedAt: '2026-11-18T06:24:03.935Z',
    ...overrides,
  };
}

function renderStudio(onNotify = vi.fn()) {
  render(
    <ConnectorStudio
      connectorId={DRAFT_ID}
      connectorName="ERP数据库"
      draftContent={connectorInitial('connector.erp')}
      onNotify={onNotify}
    />,
  );
  return onNotify;
}

beforeEach(() => {
  useConnectorStore.getState().reset();
  vi.clearAllMocks();
  api.getMetadataSnapshots.mockResolvedValue({ items: [], nextCursor: null });
  api.getHealthHistory.mockResolvedValue({
    connectorId: 'connector.ERP数据库',
    hours: 24,
    items: [],
    summary: { total: 0, healthy: 0, unhealthy: 0, avgLatencyMs: 0 },
  });
  api.getProposals.mockResolvedValue({ items: [], nextCursor: null });
});

describe('ConnectorStudio connection config bootstrap', () => {
  it('auto-creates the connector entity when GET returns CONNECTOR_NOT_FOUND', async () => {
    api.getById.mockRejectedValueOnce(notFoundError());
    api.create.mockResolvedValueOnce(makeConnector());
    renderStudio();

    expect(await screen.findByRole('heading', { name: '连接配置' })).toBeInTheDocument();
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({
      name: 'ERP数据库',
      type: 'postgresql',
      draftId: DRAFT_ID,
      authType: 'none',
      databaseConfig: { host: '', port: 5432, database: '', username: '', ssl: false },
    }));
    expect(screen.getByLabelText('名称')).toHaveValue('ERP数据库');
    expect(screen.getByLabelText('端口')).toHaveValue(5432);
    expect(useConnectorStore.getState().connector?.id).toBe('connector.ERP数据库');
    await waitFor(() => expect(api.getMetadataSnapshots).toHaveBeenCalledWith(DRAFT_ID));
    expect(screen.queryByText(/CONNECTOR_NOT_FOUND/)).not.toBeInTheDocument();
  });

  it('renders an existing connector without creating a second entity', async () => {
    api.getById.mockResolvedValueOnce(makeConnector({
      databaseConfig: { host: '10.0.0.8', port: 5433, database: 'mes', username: 'reader', ssl: true },
      description: 'ERP 主库',
    }));
    renderStudio();

    expect(await screen.findByRole('heading', { name: '连接配置' })).toBeInTheDocument();
    expect(api.create).not.toHaveBeenCalled();
    expect(screen.getByLabelText('主机')).toHaveValue('10.0.0.8');
    expect(screen.getByLabelText('端口')).toHaveValue(5433);
    expect(screen.getByLabelText('数据库名')).toHaveValue('mes');
    expect(screen.getByLabelText('描述')).toHaveValue('ERP 主库');
  });

  it('saves edited connection config through PUT and reports success', async () => {
    api.getById.mockResolvedValueOnce(makeConnector());
    api.update.mockResolvedValueOnce(makeConnector({
      databaseConfig: { host: '10.0.0.9', port: 5432, database: 'erp', username: 'reader', ssl: false },
    }));
    const onNotify = renderStudio();

    const hostInput = await screen.findByLabelText('主机');
    fireEvent.change(hostInput, { target: { value: '10.0.0.9' } });
    fireEvent.change(screen.getByLabelText('数据库名'), { target: { value: 'erp' } });
    fireEvent.click(screen.getByRole('button', { name: /保存配置/ }));

    await waitFor(() => expect(api.update).toHaveBeenCalledWith(
      DRAFT_ID,
      expect.objectContaining({
        databaseConfig: { host: '10.0.0.9', port: 5432, database: 'erp', username: '', ssl: false },
      }),
    ));
    expect(onNotify).toHaveBeenCalledWith('配置已保存');
  });

  it('tests the connection and renders the latency result', async () => {
    api.getById.mockResolvedValueOnce(makeConnector());
    api.testConnection.mockResolvedValueOnce({
      connectorId: 'connector.ERP数据库',
      status: 'ok',
      latencyMs: 12,
      details: { serverVersion: '14.2' },
    });
    const onNotify = renderStudio();

    await screen.findByRole('heading', { name: '连接配置' });
    fireEvent.click(screen.getAllByRole('button', { name: /测试连接/ })[0]);

    expect(await screen.findByText(/状态: ok · 延迟: 12ms/)).toBeInTheDocument();
    expect(api.testConnection).toHaveBeenCalledWith(DRAFT_ID);
    expect(onNotify).toHaveBeenCalledWith('连接测试完成');
  });

  it('does not auto-create on errors other than CONNECTOR_NOT_FOUND', async () => {
    api.getById.mockRejectedValueOnce(Object.assign(new Error('governance offline'), { code: 'HTTP_500' }));
    renderStudio();

    expect(await screen.findByText(/连接配置实体加载失败：governance offline/)).toBeInTheDocument();
    expect(api.create).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: '连接配置' })).not.toBeInTheDocument();
  });

  it('offers a retry that creates the entity after a failed auto-create', async () => {
    api.getById.mockRejectedValueOnce(notFoundError());
    api.create.mockRejectedValueOnce(new Error('permission denied'));
    renderStudio();

    const retry = await screen.findByRole('button', { name: /创建 \/ 重试/ });
    api.getById.mockRejectedValueOnce(notFoundError());
    api.create.mockResolvedValueOnce(makeConnector());
    fireEvent.click(retry);

    expect(await screen.findByRole('heading', { name: '连接配置' })).toBeInTheDocument();
    expect(api.create).toHaveBeenCalledTimes(2);
  });
});
