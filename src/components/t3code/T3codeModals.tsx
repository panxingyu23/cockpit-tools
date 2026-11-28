import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, ExternalLink, Pencil, Plus, RefreshCw, Search, Settings2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ModalErrorMessage, useModalErrorState } from '../ModalErrorMessage';
import { useEscCloseTopmost } from '../../hooks/useEscClose';
import { useModalFocusTrap } from '../../hooks/useModalFocusTrap';
import type { Page } from '../../types/navigation';
import type {
  T3CodeAccountDriverKind,
  T3CodeDriverKind,
  T3CodeProviderInstanceView,
  T3CodeProviderWorkspaceView,
} from '../../types/t3code';
import {
  getAvailableProviderAccounts,
  getProviderDriverLabel,
  getT3codePlatformSpec,
  isAccountBindableDriver,
} from './t3codePlatformRegistry';
import { formatAccountLabel, T3codeQuotaSection } from './t3codePresentation';
import { PlatformLaunchPathField } from '../PlatformLaunchPathField';
import { T3codeRuntimeSetup } from './T3codeRuntimeSetup';
import { formatQoderError } from '../../utils/qoderErrors';

export type T3codeModalState =
  | { kind: 'add'; driver: T3CodeAccountDriverKind }
  | { kind: 'switch'; instance: T3CodeProviderInstanceView }
  | { kind: 'rename'; instance: T3CodeProviderInstanceView }
  | { kind: 'runtime'; instance: T3CodeProviderInstanceView }
  | { kind: 'remove'; instance: T3CodeProviderInstanceView };

interface T3codeModalsProps {
  modal: T3codeModalState;
  workspace: T3CodeProviderWorkspaceView | null;
  gatewayName: string;
  maskAccountText: (value?: string | null) => string;
  renderPlanBadge: (driver: T3CodeDriverKind, id?: string, plan?: string, apiService?: boolean) => ReactNode;
  onClose: () => void;
  onAdd: (driver: T3CodeAccountDriverKind, accountId: string) => Promise<unknown>;
  onSwitch: (instance: T3CodeProviderInstanceView, accountId: string) => Promise<unknown>;
  onRename?: (instance: T3CodeProviderInstanceView, displayName: string) => Promise<unknown>;
  onRemove: (instance: T3CodeProviderInstanceView) => Promise<unknown>;
  onNavigate?: (page: Page) => void;
}

export function T3codeModals({
  modal, workspace, gatewayName, maskAccountText, renderPlanBadge, onClose, onAdd, onSwitch, onRename, onRemove, onNavigate,
}: T3codeModalsProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [pathSaving, setPathSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [draftName, setDraftName] = useState(() => (modal.kind === 'rename' ? modal.instance.displayName : ''));
  const [missingCli, setMissingCli] = useState<'codebuddy_cli' | 'qoder_cli' | 'qoder_cn_cli' | null>(null);
  const modalError = useModalErrorState();
  const dialogRef = useRef<HTMLFormElement>(null);

  const modalKey = modal.kind === 'add'
    ? `add:${modal.driver}`
    : `${modal.kind}:${modal.instance.instanceId}`;
  const prevModalKeyRef = useRef(modalKey);
  useEffect(() => {
    if (prevModalKeyRef.current === modalKey) return;
    prevModalKeyRef.current = modalKey;
    setSearch('');
    setSelectedId('');
    setMissingCli(null);
    setDraftName(modal.kind === 'rename' ? modal.instance.displayName : '');
  }, [modalKey, modal]);

  const pickingAccount = modal.kind === 'add' || modal.kind === 'switch';
  const runtimeSetup = modal.kind === 'runtime';
  const remove = modal.kind === 'remove';
  const rename = modal.kind === 'rename';
  const accountDriver: T3CodeAccountDriverKind | null =
    modal.kind === 'add'
      ? modal.driver
      : isAccountBindableDriver(modal.instance.driver)
        ? modal.instance.driver
        : null;
  const spec = accountDriver ? getT3codePlatformSpec(accountDriver) : null;
  const platformLabel = modal.kind === 'add'
    ? getT3codePlatformSpec(modal.driver).label
    : getProviderDriverLabel(modal.instance.driver, modal.instance.rawDriver);
  const accounts = pickingAccount && accountDriver ? getAvailableProviderAccounts(workspace, accountDriver) : [];
  const matches = accounts.filter((account) => {
    const query = search.trim().toLowerCase();
    return [formatAccountLabel(account, gatewayName, maskAccountText), account.planBadge]
      .some((value) => value?.toLowerCase().includes(query));
  });
  const selected = accounts.some((account) => account.id === selectedId);
  const disabled = busy || pathSaving;

  const { action, HeaderIcon, submitLabel, submitClassName, canSubmit } = (() => {
    switch (modal.kind) {
      case 'add':
        return {
          action: t('t3code.providerWorkspace.addAccount'),
          HeaderIcon: Plus,
          submitLabel: t('t3code.providerWorkspace.addAccount'),
          submitClassName: 'btn-primary',
          canSubmit: selected,
        };
      case 'switch':
        return {
          action: t(
            modal.instance.boundAccountId || modal.instance.boundAccountEmail
              ? 't3code.providerWorkspace.switchAccount'
              : 't3code.overview.bindAccountAction',
          ),
          HeaderIcon: RefreshCw,
          submitLabel: t(
            modal.instance.boundAccountId || modal.instance.boundAccountEmail
              ? 't3code.providerWorkspace.switchAccount'
              : 't3code.overview.bindAccountAction',
          ),
          submitClassName: 'btn-primary',
          canSubmit: selected && Boolean(accountDriver) && !modal.instance.hasCustomRouting,
        };
      case 'rename':
        return {
          action: t('t3code.providerWorkspace.renameInstance'),
          HeaderIcon: Pencil,
          submitLabel: t('common.save'),
          submitClassName: 'btn-primary',
          canSubmit: Boolean(draftName.trim()),
        };
      case 'runtime':
        return {
          action: t('appPath.missing.configurePath'),
          HeaderIcon: Settings2,
          submitLabel: '',
          submitClassName: 'btn-primary',
          canSubmit: false,
        };
      case 'remove':
        return {
          action: t('t3code.overview.removeAccount'),
          HeaderIcon: AlertTriangle,
          submitLabel: t('t3code.overview.removeAccount'),
          submitClassName: 'btn-danger',
          canSubmit: true,
        };
      default: {
        const _exhaustive: never = modal;
        return _exhaustive;
      }
    }
  })();

  const close = useCallback(() => {
    if (!disabled) onClose();
  }, [disabled, onClose]);

  useEscCloseTopmost(true, close, dialogRef);
  useModalFocusTrap(dialogRef, true);

  const submit = async () => {
    if (busy) return;
    switch (modal.kind) {
      case 'runtime':
        return;
      case 'add':
        if (!selected) return;
        break;
      case 'switch':
        if (!selected || !accountDriver || modal.instance.hasCustomRouting) return;
        break;
      case 'rename':
        if (!draftName.trim()) {
          modalError.report?.(t('t3code.providerWorkspace.errors.nameRequired'));
          return;
        }
        break;
      case 'remove':
        break;
      default: {
        const _exhaustive: never = modal;
        return _exhaustive;
      }
    }

    modalError.clear();
    setBusy(true);
    try {
      switch (modal.kind) {
        case 'add':
          await onAdd(modal.driver, selectedId);
          break;
        case 'switch':
          await onSwitch(modal.instance, selectedId);
          break;
        case 'rename':
          await onRename?.(modal.instance, draftName.trim());
          break;
        case 'remove':
          await onRemove(modal.instance);
          break;
        default: {
          const _exhaustive: never = modal;
          return _exhaustive;
        }
      }
      onClose();
    } catch (error) {
      const message = String(error).replace(/^Error: /, '');
      if (pickingAccount && message === 'CLI_PATH_NOT_FOUND:codebuddy_cli') {
        setMissingCli('codebuddy_cli');
      } else if (pickingAccount && message === 'CLI_PATH_NOT_FOUND:qoder_cn_cli') {
        setMissingCli('qoder_cn_cli');
      } else if (pickingAccount && message === 'CLI_PATH_NOT_FOUND:qoder_cli') {
        setMissingCli('qoder_cli');
      } else if (accountDriver === 'qoder' || accountDriver === 'qoder_cn') {
        modalError.report?.(formatQoderError(error, accountDriver === 'qoder_cn' ? 'cn' : 'global'));
      } else {
        modalError.report?.(message);
      }
      setBusy(false);
    }
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="modal-overlay t3code-modal-overlay">
      <form
        className={`modal t3code-dialog${remove || rename ? ' is-compact' : ''}`}
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="t3code-dialog-title"
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled) void submit();
        }}
      >
        <div className="modal-header t3code-dialog-header">
          <div className="t3code-dialog-title-wrap">
            <span className={`t3code-dialog-title-icon${remove ? ' is-danger' : ''}`} aria-hidden="true">
              <HeaderIcon size={17} />
            </span>
            <h2 id="t3code-dialog-title">{action} · {platformLabel}</h2>
          </div>
          <button className="modal-close" type="button" aria-label={t('common.close')} disabled={disabled} onClick={close}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body t3code-dialog-body">
          <ModalErrorMessage message={modalError.message} scrollKey={modalError.scrollKey} />
          {missingCli && (
            <PlatformLaunchPathField target={missingCli} recovery disabled={busy} onSaving={setPathSaving}
              onSaved={() => {
                setMissingCli(null);
                void submit();
              }} />
          )}
          {(() => {
            switch (modal.kind) {
              case 'add':
              case 'switch':
                return (
                  <div className="t3code-switch-picker">
                    {(accounts.length > 0 || (onNavigate && spec)) && (
                      <div className="t3code-switch-picker-top">
                        {accounts.length > 0 && (
                          <div className="search-box t3code-modal-search">
                            <Search size={15} className="search-icon" />
                            <input type="search" value={search} disabled={disabled} aria-label={t('common.search')}
                              placeholder={t('common.search')} onChange={(event) => {
                                setSearch(event.target.value);
                                setSelectedId('');
                                modalError.clear();
                              }} />
                          </div>
                        )}
                        {onNavigate && spec && (
                          <button type="button" className="btn btn-secondary btn-sm t3code-inline-link-btn" disabled={disabled}
                            onClick={() => {
                              onClose();
                              onNavigate(spec.navPage);
                            }}>
                            <ExternalLink size={13} />
                            {t('t3code.overview.goAddSourceAccount', { platform: spec.label })}
                          </button>
                        )}
                      </div>
                    )}
                    {matches.length && accountDriver ? (
                      <div className="t3code-picker-list" role="group" aria-label={t('t3code.providerWorkspace.platformAccount')}>
                        {matches.map((account) => {
                          const isSelected = account.id === selectedId;
                          const label = formatAccountLabel(account, gatewayName, maskAccountText);
                          return (
                            <button key={account.id} type="button" aria-pressed={isSelected} disabled={disabled}
                              className={`t3code-picker-option${isSelected ? ' is-selected' : ''}`}
                              onClick={() => {
                                modalError.clear();
                                setSelectedId(account.id);
                              }}>
                              <span className="t3code-picker-option-head">
                                <span className={`t3code-picker-radio${isSelected ? ' is-checked' : ''}`} aria-hidden="true">
                                  {isSelected && <Check size={12} className="t3code-picker-check" />}
                                </span>
                                <span className="t3code-picker-option-name" title={label}>{label}</span>
                                {renderPlanBadge(accountDriver, account.id, account.planBadge, account.isApiService)}
                              </span>
                              <div className="t3code-picker-option-quota">
                                <T3codeQuotaSection driver={accountDriver} windows={account.windows}
                                  quotaSummaryGroups={account.quotaSummaryGroups} providerQuota={account.providerQuota}
                                  allowQuotaOverflow={account.isApiService}
                                  compact emptyLabel={t('t3code.quotaQuery.empty')} />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="t3code-picker-empty-box">
                        <p className="t3code-picker-empty">
                          {t(accounts.length ? 'common.shared.noMatch.title' : 't3code.providerWorkspace.noAccounts')}
                        </p>
                      </div>
                    )}
                  </div>
                );
              case 'rename':
                return (
                  <div className="t3code-rename-field">
                    <label className="t3code-rename-label" htmlFor="t3code-rename-input">
                      {t('t3code.providerWorkspace.instanceNameLabel')}
                    </label>
                    <input
                      id="t3code-rename-input"
                      type="text"
                      className="t3code-rename-input"
                      value={draftName}
                      disabled={disabled}
                      autoFocus
                      maxLength={80}
                      aria-label={t('t3code.providerWorkspace.instanceNameLabel')}
                      placeholder={t('t3code.providerWorkspace.instanceNamePlaceholder')}
                      onChange={(event) => {
                        modalError.clear();
                        setDraftName(event.target.value);
                      }}
                    />
                  </div>
                );
              case 'runtime':
                return <T3codeRuntimeSetup instance={modal.instance} workspace={workspace} />;
              case 'remove':
                return (
                  <div className="t3code-confirm-card">
                    <div className="t3code-confirm-account">
                      <span className="t3code-confirm-account-name">
                        {maskAccountText(modal.instance.boundAccountEmail || modal.instance.displayName)}
                      </span>
                      {isAccountBindableDriver(modal.instance.driver) && renderPlanBadge(
                        modal.instance.driver,
                        modal.instance.boundAccountId,
                        modal.instance.boundAccountPlan,
                        modal.instance.boundIsApiService,
                      )}
                    </div>
                    <p className="t3code-confirm-text">
                      {t('t3code.providerWorkspace.deleteConfirmDesc', {
                        name: maskAccountText(modal.instance.boundAccountEmail || modal.instance.displayName),
                      })}
                    </p>
                  </div>
                );
              default: {
                const _exhaustive: never = modal;
                return _exhaustive;
              }
            }
          })()}
        </div>
        <div className="modal-footer t3code-dialog-footer">
          <button className="btn btn-secondary" type="button" disabled={disabled} onClick={close}>
            {t(runtimeSetup ? 'common.close' : 'common.cancel')}
          </button>
          {!runtimeSetup && (
            <button
              className={`btn ${submitClassName} t3code-dialog-submit`}
              type="submit"
              aria-busy={busy}
              disabled={disabled || !canSubmit}
            >
              <span className="t3code-dialog-action-label" aria-hidden={busy}>{submitLabel}</span>
              <span className="t3code-dialog-action-label" aria-hidden={!busy}>
                <RefreshCw size={14} aria-hidden="true" className={busy ? 'loading-spinner' : undefined} />
                <span>{t('common.loading')}</span>
              </span>
            </button>
          )}
        </div>
      </form>
    </div>,
    document.body,
  );
}
