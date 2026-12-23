import type { JSX } from 'react'
export function Background(): JSX.Element {
  return (
    <div className="bg" aria-hidden="true">
      <div className="bg__blob bg__blob--1" />
      <div className="bg__blob bg__blob--2" />
      <div className="bg__blob bg__blob--3" />
      <div className="bg__blob bg__blob--4" />
      <div className="bg__noise" />
    </div>
  )
}
