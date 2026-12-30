import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { PASSPORT_DEVICE_ASSET_ROUTE, PASSPORT_PHONE_ASSET_ROUTE, PASSPORT_SCREEN_ASSET_ROUTE } from '../../types/passport.js'
import type { PassportConnectionStatus } from '../../types/passport.js'
import { hostRoute } from '../host-route.js'
import type { Translate } from '../localization.js'

function DeviceCallout({ part, label, help }: {
  part: 'connect' | 'appearance' | 'framing' | 'mode' | 'end' | 'power' | 'indicator' | 'usb' | 'up' | 'down' | 'ok'
  label: string
  help?: string
}) {
  return <div className={'xmimo-passport-callout xmimo-passport-callout-' + part}
    data-side={part === 'connect' || part === 'mode' || part === 'power' || part === 'indicator' || part === 'usb' ? 'left' : 'right'}>
    <strong>{label}</strong>
    {help && <>
      <span>{help}</span>
      <Tooltip label={help} openOnClick portal side="top">
        <Button type="button" variant="ghost" size="sm" aria-label={label + ' · ' + help}>{label}</Button>
      </Tooltip>
    </>}
  </div>
}

interface DiagramProps {
  phone: boolean
  activity: PassportConnectionStatus['activity']
  t: Translate
}

export function PassportDiagram({ phone, activity, t }: DiagramProps) {
  if (phone) {
    const phase = activity?.phase ?? 'idle'
    return <figure className="xmimo-passport-device xmimo-passport-phone">
      <div className="xmimo-passport-device-art">
        <img width={434} height={900} src={hostRoute(PASSPORT_PHONE_ASSET_ROUTE)} alt={t('passport.phoneDiagram')} />
        <span className="xmimo-passport-phone-state" aria-hidden="true" data-phase={phase}>
          <i />{t(`passport.phonePhase.${phase}`)}
        </span>
        <span className="xmimo-passport-phone-controls" aria-hidden="true">
          <span>{t('passport.phoneSwitch')}</span>
          <span>{t('passport.phoneHold')}</span>
          <span>{t('passport.phoneHangup')}</span>
        </span>
      </div>
      <DeviceCallout part="connect" label={t('passport.phoneConnect')} help={t('passport.phoneRight')} />
      <DeviceCallout part="appearance" label={t('passport.phoneAppearance')} help={t('passport.phoneLeft')} />
      <DeviceCallout part="framing" label={t('passport.phoneFraming')} help={t('passport.phoneVertical')} />
      <DeviceCallout part="mode" label={t('passport.phoneMode')} help={t('passport.phoneModeHelp')} />
      <DeviceCallout part="end" label={t('passport.phoneEnd')} help={t('passport.phoneEndHelp')} />
    </figure>
  }
  return <figure className="xmimo-passport-device">
    <div className="xmimo-passport-device-art">
      <img width={480} height={739} src={hostRoute(PASSPORT_DEVICE_ASSET_ROUTE)} alt={t('passport.deviceDiagram')} />
      <img className="xmimo-passport-device-screen" src={hostRoute(PASSPORT_SCREEN_ASSET_ROUTE)} alt="" aria-hidden="true" />
      <div className="xmimo-passport-device-reply" aria-label={t('passport.replyText')}>
        <span>{t('passport.replyText')}</span>
        <p>{activity?.reply || t('passport.noReply')}</p>
      </div>
    </div>
    <DeviceCallout part="power" label={t('passport.powerButton')} help={t('passport.powerHelp')} />
    <DeviceCallout part="indicator" label={t('passport.indicator')} />
    <DeviceCallout part="usb" label={t('passport.usbPort')} />
    <DeviceCallout part="up" label={t('passport.upButton')} help={t('passport.upHelp')} />
    <DeviceCallout part="down" label={t('passport.downButton')} help={t('passport.downHelp')} />
    <DeviceCallout part="ok" label={t('passport.okButton')} help={t('passport.okHelp')} />
  </figure>
}
