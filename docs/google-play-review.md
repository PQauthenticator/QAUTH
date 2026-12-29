# Google Play review guide

QAUTH is a free, local-first authenticator and encrypted password vault. The Android app opens the production service at https://qauth.tech/. There is no subscription, invitation code, email login or paid content. Review the same build and security mechanisms available to regular users.

## Device requirements

Use Android with a current compatible browser, a device screen lock and a passkey provider that supports the WebAuthn PRF extension. A PRF-compatible security key can also be used if supported by the device and browser. QAUTH requires user verification when enrolling and unlocking a persistent vault. The device provider may prompt for a PIN, fingerprint or other supported verification. A second compatible device or browser profile is needed for the corresponding cross-device workflows. Use only invented credentials and test data.

## Inspect the app immediately

1. Launch QAUTH and select **Try demo accounts**.
2. Under **Codes**, inspect the sample rotating verification codes. Add, edit or remove an invented account using **Add account**. A QR code supplied by a test service can also be scanned or imported. Never add a real service's enrollment secret during review.
3. Under **Passwords**, inspect the sample password. Add an invented record using **Add password**, then inspect and edit it.
4. Under **Approvals**, select **Send test request**, then approve or reject the request. The demo uses the same ML-DSA-65 signature and ML-KEM-768 key exchange primitives. In a persistent vault, **Try another browser** also provides a cross-browser pairing workflow.
5. Open **Settings** and **Security Center** to inspect the available tools and security guidance. The demo is temporary and does not persist real vault data.

## Inspect encrypted storage and device protection

1. Exit the demo and select **Create local vault**. This initializes an on-device vault without a remote account.
2. Save the generated recovery key privately for this test session and confirm it as prompted.
3. Select **Create passkey**, complete the device's verification prompts and choose the same passkey when asked to verify it.
4. Select **Open vault**. Add invented entries, use **Lock**, and unlock with the enrolled passkey. If the provider does not support PRF, choose a compatible provider. There is no authentication bypass.
5. In **Settings**, download the encrypted local backup. On a fresh compatible browser profile or device, choose **Restore backup** with the file and its matching recovery key. Confirm the new recovery key and set up that device's passkey.

## Optional online functions

Cloud sync is disabled by default. Enable it only with a disposable test vault using **Settings > Cloud backup & sync > Enable cloud sync** and follow the recovery-key confirmation. This creates a pseudonymous cloud account. Wait for sync to finish. On another compatible device, **Restore cloud account** takes the original cloud recovery key and requires its own passkey. Device management and deletion are available under **Manage cloud account**. Delete only the test account. See https://qauth.tech/privacy.html#delete.

For device transfer, open **Receive a vault** on a second device. On the source device, use **Settings > Transfer to device** and scan the receiving device's QR code or enter its transfer code. Finish the receiving device's local setup.

For push alerts, open Settings and select **Enable alerts** where supported. Allow notifications in the browser and device settings. Send a test approval request. Push delivery depends on the browser and OS notification permissions.

To check import tools, use synthetic exports from Google Authenticator or a test KeePass database with its own test password. Never use a real vault or provide personal recovery keys to QAUTH support.

## Access limitations

The demo provides immediate access to the interface and demonstration workflows. It does not grant persistent or cloud access. Device-bound user verification, PRF support, local storage and network access are necessary for the respective workflows. Full cloud and multi-device testing requires the stated device setup. This guide does not certify that every review environment supports these prerequisites.
