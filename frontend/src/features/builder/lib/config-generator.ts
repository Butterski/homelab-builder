/**
 * The IP plan the Config Generator page writes itself. Every other file
 * comes from the backend (buildApi.generateConfig).
 */

import type { HardwareNode } from '../../../types'

// ─── IP plan ──────────────────────────────────────────────────────────────────
export function generateIpPlan(nodes: HardwareNode[]): string {
    const lines: string[] = [
        '# IP Address Plan (Calculated by Backend)',
        `# Generated: ${new Date().toISOString()}`,
        '',
        'Name'.padEnd(30) + 'IP Address'.padEnd(20) + 'Type',
        '-'.repeat(70)
    ]

    const allItems: { name: string, ip: string, type: string }[] = []

    nodes.forEach(n => {
        if (n.ip) allItems.push({ name: n.name, ip: n.ip, type: n.type })
        n.vms?.forEach(vm => {
            if (vm.ip) allItems.push({ name: vm.name, ip: vm.ip, type: vm.type })
        })
    })

    // Sort by IP
    allItems.sort((a, b) => {
        const ipA = a.ip.split('.').map(Number);
        const ipB = b.ip.split('.').map(Number);
        for (let i = 0; i < 4; i++) {
            if (ipA[i] !== ipB[i]) return ipA[i] - ipB[i];
        }
        return 0;
    });

    allItems.forEach(item => {
        lines.push(`${item.name.padEnd(30)}${item.ip.padEnd(20)}${item.type}`)
    })

    return lines.join('\n')
}
