// Synthetic v1 protobuf with short, single-byte field lengths for test QR images.
export function transferQR(index = 0, size = 1, id = 7, type = 2, algorithm = 1, digits = 1) {
  const label = Buffer.from('Example:sample-' + index)
  const key = Buffer.alloc(20, index + 1)
  const account = [10, key.length, ...key, 18, label.length, ...label, 32, algorithm, 40, digits, 48, type]
  const bytes = Buffer.from([10, account.length, ...account, 16, 1, 24, size, 32, index, 40, id])
  return 'otpauth-migration://offline?data=' + encodeURIComponent(bytes.toString('base64'))
}

export function combinedQR() {
  const parts = [0, 1, 1].map((i) => {
    const payload = new URL(transferQR(i, 2)).searchParams.get('data')
    return Buffer.from(payload, 'base64').subarray(0, -8)
  })
  const bytes = Buffer.concat([...parts, Buffer.from([16, 1, 24, 1])])
  return 'otpauth-migration://offline?data=' + encodeURIComponent(bytes.toString('base64'))
}
