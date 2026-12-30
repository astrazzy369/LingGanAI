// Access group IDs remain stable across local database upgrades.
export const membershipTiers=['basic','plus','standard','premium'] as const
export type MembershipTier=typeof membershipTiers[number]
export const membershipLabels:Record<MembershipTier,string>={basic:'本地用户',plus:'权限组二',standard:'权限组三',premium:'权限组四'}
export function hasMembership(tier:MembershipTier,required:MembershipTier){
 return membershipTiers.includes(required)&&membershipTiers.indexOf(tier)>=membershipTiers.indexOf(required)
}
