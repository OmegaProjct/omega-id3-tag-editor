import { useEffect, useRef, useState } from 'react';
import { Check, Download } from 'lucide-react';
import { getTranslations } from '../i18n';
import type { Language, UpdateCheckResult } from '../types';

export interface MenuBarProps {
  lang: Language;
  recursive: boolean;
  overwriteExisting: boolean;
  renameFiles: boolean;
  hasDrafts: boolean;
  hasTracks: boolean;
  hasPreviousFolders: boolean;
  hasDropbox: boolean;
  updateInfo: UpdateCheckResult | null;
  onScanFolders: () => void;
  onAddFiles: () => void;
  onOpenDropboxFolder: () => void;
  onRescanFolders: () => void;
  onSaveDrafts: () => void;
  onDiscardDrafts: () => void;
  onExit: () => void;
  onOpenRules: () => void;
  onOpenSettings: () => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onToggleRecursive: () => void;
  onToggleOverwrite: () => void;
  onToggleRename: () => void;
  onSetLanguage: (lang: Language) => void;
  onCheckUpdates: () => void;
  onOpenWebsite: () => void;
  onOpenGitHub: () => void;
}

type MenuId = 'file' | 'edit' | 'view' | 'help' | null;

export function MenuBar(props: MenuBarProps) {
  const tr = getTranslations(props.lang);
  const [openMenu, setOpenMenu] = useState<MenuId>(null);
  const barRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const runAndClose = (fn: () => void) => {
    barRef.current?.querySelector<HTMLButtonElement>('.menu-trigger[aria-expanded="true"]')?.focus();
    setOpenMenu(null);
    fn();
  };

  const renderItem = (
    label: string,
    onClick: () => void,
    opts?: { disabled?: boolean; checked?: boolean; badge?: string },
  ) => (
    <button
      type="button"
      className="menu-dropdown-item"
      disabled={opts?.disabled}
      onClick={() => runAndClose(onClick)}
    >
      <span className="menu-check">{opts?.checked ? <Check size={13} /> : null}</span>
      <span style={{ flex: 1, textAlign: 'left' }}>{label}</span>
      {opts?.badge && <span className="badge badge-complete">{opts.badge}</span>}
    </button>
  );

  return (
    <nav ref={barRef} className="menubar" aria-label={tr.menuLabel}>
      <div className="menubar-left">
        <div className="menubar-brand">
          <img src="/logo.png" alt="" width={20} height={20} style={{ borderRadius: '50%' }} />
          <span>Omega ID3</span>
        </div>

        {(
          [
            ['file', tr.menu.file],
            ['edit', tr.menu.edit],
            ['view', tr.menu.view],
            ['help', tr.menu.help],
          ] as Array<[Exclude<MenuId, null>, string]>
        ).map(([id, label]) => (
          <div key={id} className="menu-root">
            <button
              type="button"
              className={`menu-trigger ${openMenu === id ? 'open' : ''}`}
              aria-expanded={openMenu === id}
              onClick={() => setOpenMenu((cur) => (cur === id ? null : id))}
              onMouseEnter={() => {
                if (openMenu !== null) setOpenMenu(id);
              }}
            >
              {label}
              {id === 'help' && props.updateInfo?.updateAvailable && (
                <span className="menu-dot" title={tr.updateAvailableShort} />
              )}
            </button>

            {openMenu === id && (
              <div className="menu-dropdown">
                {id === 'file' && (
                  <>
                    {renderItem(tr.addFolders, props.onScanFolders)}
                    {renderItem(tr.addFiles, props.onAddFiles)}
                    {props.hasDropbox && renderItem(tr.openDropbox, props.onOpenDropboxFolder)}
                    {renderItem(tr.rescanFolders, props.onRescanFolders, { disabled: !props.hasPreviousFolders })}
                    <div className="menu-sep" />
                    {renderItem(tr.saveSelected, props.onSaveDrafts, { disabled: !props.hasDrafts })}
                    {renderItem(tr.discardDrafts, props.onDiscardDrafts, { disabled: !props.hasDrafts })}
                    <div className="menu-sep" />
                    {renderItem(tr.menu.exit, props.onExit)}
                  </>
                )}

                {id === 'edit' && (
                  <>
                    {renderItem(tr.ruleMatrix, props.onOpenRules)}
                    {renderItem(tr.settings, props.onOpenSettings)}
                    <div className="menu-sep" />
                    {renderItem(tr.selectAll, props.onSelectAll, { disabled: !props.hasTracks })}
                    {renderItem(tr.clearSelection, props.onClearSelection, { disabled: !props.hasTracks })}
                  </>
                )}

                {id === 'view' && (
                  <>
                    {renderItem(tr.subfolders, props.onToggleRecursive, { checked: props.recursive })}
                    {renderItem(tr.overwriteExisting, props.onToggleOverwrite, { checked: props.overwriteExisting })}
                    {renderItem(tr.renameFiles, props.onToggleRename, { checked: props.renameFiles })}
                    <div className="menu-sep" />
                    {renderItem('Deutsch', () => props.onSetLanguage('de'), { checked: props.lang === 'de' })}
                    {renderItem('English', () => props.onSetLanguage('en'), { checked: props.lang === 'en' })}
                  </>
                )}

                {id === 'help' && (
                  <>
                    {renderItem(tr.menu.checkUpdates, props.onCheckUpdates, {
                      badge: props.updateInfo?.updateAvailable ? `v${props.updateInfo.latestVersion}` : undefined,
                    })}
                    <div className="menu-sep" />
                    {renderItem(tr.menu.website, props.onOpenWebsite)}
                    {renderItem(tr.menu.github, props.onOpenGitHub)}
                  </>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {props.updateInfo?.updateAvailable && (
        <button
          type="button"
          className="update-pill"
          onClick={props.onCheckUpdates}
        >
          <Download size={13} />
          <span>
            {tr.updateAvailableShort}: v{props.updateInfo.latestVersion}
          </span>
        </button>
      )}
    </nav>
  );
}
