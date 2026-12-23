/**
 * The macOS menu bar. Windows runs without a menu, but on a Mac the menu is what makes ⌘C, ⌘V, ⌘A,
 * ⌘Z, ⌘W, ⌘Q, ⌘H and ⌘M work at all, in our own fields and inside the Browser tab's pages.
 */
import { Menu, type MenuItemConstructorOptions } from 'electron'

/** Sidebar order (Nav.tsx); ⌘1 to ⌘7 jump to them and Settings gets the usual ⌘comma. */
const SECTIONS: { id: string; label: string }[] = [
  { id: 'download', label: 'Download' },
  { id: 'browser', label: 'Browser' },
  { id: 'trends', label: 'Trends' },
  { id: 'convert', label: 'Convert' },
  { id: 'transcribe', label: 'Transcribe' },
  { id: 'queue', label: 'Queue' },
  { id: 'capture', label: 'Captures' }
]

export function installMacMenu(goTo: (tab: string) => void, dev: boolean): void {
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'VFetch',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'Cmd+,', click: () => goTo('settings') },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        ...SECTIONS.map((s, i): MenuItemConstructorOptions => ({ label: s.label, accelerator: `Cmd+${i + 1}`, click: () => goTo(s.id) })),
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(dev ? ([{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]) : [])
      ]
    },
    {
      role: 'window',
      label: 'Window',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }, { type: 'separator' }, { role: 'front' }]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
