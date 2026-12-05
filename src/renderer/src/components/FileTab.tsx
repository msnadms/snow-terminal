import { memo, useMemo } from 'react'
import CodeLinkView from './CodeLinkView'

interface FileTabProps {
  active: boolean
  id: number
  root: string
  path: string
  line?: number
  endLine?: number
  lineKey?: number
  link?: boolean
  onOpenCommit: (cwd: string, hash: string) => void
}

function FileTab({
  active,
  id,
  root,
  path,
  line,
  endLine,
  lineKey,
  link,
  onOpenCommit
}: FileTabProps): React.JSX.Element {
  const target = useMemo(
    () => ({ root, path, line, endLine, key: lineKey ?? id }),
    [root, path, line, endLine, lineKey, id]
  )
  return (
    <CodeLinkView active={active} target={target} onOpenCommit={onOpenCommit} wholeFile={!link} />
  )
}

export default memo(FileTab)
