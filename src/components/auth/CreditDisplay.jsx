export default function CreditDisplay({ wallet }) {
  if (!wallet) return null;

  const { monthlyBalance, signupBonusBalance, totalAvailable } = wallet;

  return (
    <div className="bg-violet-50 rounded-xl p-3 border border-violet-100 mb-4">
      <h3 className="text-xs font-bold text-violet-900 mb-1 flex items-center gap-1">
        ✨ AI Credits
      </h3>
      <div className="flex gap-4 text-xs">
        <div>
          <div className="text-gray-500">Monthly</div>
          <div className="font-semibold text-gray-800">{monthlyBalance}</div>
        </div>
        <div>
          <div className="text-gray-500">Bonus</div>
          <div className="font-semibold text-gray-800">{signupBonusBalance}</div>
        </div>
        <div className="border-l border-violet-200 pl-3">
          <div className="text-gray-500">Available</div>
          <div className="font-bold text-violet-700">{totalAvailable}</div>
        </div>
      </div>
    </div>
  );
}
